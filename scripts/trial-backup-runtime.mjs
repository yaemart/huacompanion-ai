import http from "node:http";
import { setInterval, clearInterval, setImmediate } from "node:timers";
import path from "node:path";
import pg from "pg";
import { pathToFileURL } from "node:url";
import { once } from "node:events";
import { validateRenderTrial } from "./render-runtime.mjs";
import { backupConfig } from "./lib/trial-backup-config.mjs";
import { backupState } from "./lib/trial-backup-state.mjs";
import { backupTick } from "./lib/trial-backup-schedule.mjs";
import { captureBundle, runPrivate } from "./lib/trial-backup-bundle.mjs";
import { backupStore } from "./lib/trial-backup-store.mjs";
import { runBackupCycle, publishBundle } from "./lib/trial-backup-cycle.mjs";
import { createGateway, nextSupervisor } from "./lib/trial-backup-gateway.mjs";
import { backupShutdown, resumeBackupWhenOpen } from "./lib/trial-backup-shutdown.mjs";

async function assertPortAvailable(port) {
  const probe = http.createServer();
  probe.listen(port, "127.0.0.1");
  await once(probe, "listening");
  await new Promise((resolve) => probe.close(resolve));
}
export async function main(
  env = process.env,
  {
    createStore = backupStore,
    bindHost = "0.0.0.0",
    createNext = nextSupervisor,
    internalPort: selectedInternalPort,
  } = {},
) {
  process.umask(0o077);
  if (validateRenderTrial(env, "web").length)
    throw Error("Backup supervisor configuration rejected");
  const config = backupConfig(env);
  if (env.TRIAL_MAINTENANCE === "true" || env.TRIAL_BACKUP_ENABLED !== "true")
    throw Error("Backup supervisor configuration rejected");
  const port = Number(env.PORT || 10000);
  const internalPort = selectedInternalPort ?? (port === 10001 ? 10002 : 10001);
  if (
    !Number.isInteger(internalPort) ||
    internalPort < 1 ||
    internalPort > 65535 ||
    internalPort === port
  )
    throw Error("Backup supervisor port rejected");
  await assertPortAvailable(internalPort);
  const mediaRoot = path.resolve(".local/content-media");
  const state = await backupState(mediaRoot);
  await state.read();
  await runPrivate("pg_dump", ["--version"], { env });
  const store = createStore(config);
  const next = createNext({
    env,
    internalPort,
    onUnexpectedExit: () => {
      console.error("Business process exited unexpectedly");
      process.exitCode = 1;
      setImmediate(() => onStop());
    },
  });
  const gateway = createGateway({ env });
  const controller = new AbortController();
  let timer;
  let running;
  let startupWrite;
  let closing = false;
  let runCleanupFailed = false;
  const connect = () =>
    new pg.Client({
      connectionString: env.DATABASE_URL,
      application_name: "hua-trial-backup",
      connectionTimeoutMillis: 10000,
      statement_timeout: 30000,
      lock_timeout: 3000,
    });
  const run = async () => {
    const client = connect();
    let locked = false;
    let fileLocked = false;
    let startedAt;
    let capturedAt;
    let maintenanceSignal;
    let result;
    const abortDatabase = () => {
      void client.end().catch(() => {});
    };
    try {
      await client.connect();
      locked = (await client.query("SELECT pg_try_advisory_lock(726290) AS locked")).rows[0].locked;
      if (!locked) throw Error("Backup already active");
      await state.markLock(client);
      fileLocked = true;
      result = await runBackupCycle({
        freeze: async (timeout) => {
          startedAt = new Date();
          gateway.maintain();
          await state.write({ ...(await state.read()), phase: "maintenance" });
          const signal = AbortSignal.any([controller.signal, timeout]);
          maintenanceSignal = signal;
          signal.addEventListener("abort", abortDatabase, { once: true });
          await next.stop(signal);
          signal.throwIfAborted();
          const others = await client.query(`SELECT count(*) AS n FROM pg_stat_activity
            WHERE datname=current_database() AND backend_type='client backend' AND pid<>pg_backend_pid()`);
          if (Number(others.rows[0].n)) throw Error("Unknown database clients");
          await client.query("BEGIN");
          const names = (
            await client.query(
              "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
            )
          ).rows;
          if (!names.length) throw Error("Empty schema");
          const tables = names
            .map(({ tablename }) => '"' + tablename.replaceAll('"', '""') + '"')
            .join(",");
          await client.query(`LOCK TABLE ${tables} IN SHARE MODE`);
        },
        capture: async (timeout) => {
          const bundle = await captureBundle({
            databaseURL: env.DATABASE_URL,
            mediaRoot,
            client,
            signal: AbortSignal.any([controller.signal, timeout]),
          });
          capturedAt = new Date();
          return bundle;
        },
        resume: async () => {
          maintenanceSignal?.removeEventListener("abort", abortDatabase);
          await client.query("ROLLBACK").catch(() => {});
          await resumeBackupWhenOpen({
            isClosing: () => closing,
            stop: () => next.stop(),
            start: () => next.start(),
            ready: (target) => gateway.ready(target),
            record: async () => state.write({ ...(await state.read()), phase: "serving" }),
          });
        },
        publish: (bundle) =>
          publishBundle(bundle, store, {
            sourceSHA: config.sourceSHA,
            startedAt,
            capturedAt,
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(900000)]),
          }),
        cleanup: async (bundle) => {
          await bundle?.cleanup();
        },
      });
    } catch (error) {
      if (/^Backup (capture|cycle) cleanup failed$/.test(error.message)) {
        runCleanupFailed = true;
        process.exitCode = 1;
        setImmediate(() => onStop());
      }
      throw error;
    } finally {
      maintenanceSignal?.removeEventListener("abort", abortDatabase);
      try {
        if (fileLocked)
          await state.clearLock().catch(() => {
            runCleanupFailed = true;
            process.exitCode = 1;
            setImmediate(() => onStop());
          });
        if (locked) await client.query("SELECT pg_advisory_unlock(726290)").catch(() => {});
      } finally {
        try {
          await client.end();
        } catch {
          runCleanupFailed = true;
          process.exitCode = 1;
          setImmediate(() => onStop());
        }
      }
    }
    if (runCleanupFailed) throw Error("Backup database closure unresolved");
    return result;
  };
  const tick = backupTick({
    state,
    run,
    onFatal: () => {
      process.exitCode = 1;
      setImmediate(() => {
        onStop();
      });
    },
  });
  const dispatch = (force = false) => {
    if (closing || running) return;
    running = tick(force).finally(() => {
      running = undefined;
    });
  };
  const shutdown = backupShutdown({
    quiesce: () => {
      closing = true;
      clearInterval(timer);
      gateway.maintain();
    },
    abort: () => controller.abort(),
    waitRun: async () => {
      await startupWrite;
      await running;
      if (runCleanupFailed) throw Error("Backup run closure unresolved");
    },
    stopNext: () => next.stop(),
    closeGateway: async () => {
      gateway.server.closeAllConnections();
      if (gateway.server.listening)
        await new Promise((resolve, reject) =>
          gateway.server.close((error) => (error ? reject(error) : resolve())),
        );
    },
    closeStore: () => store.close(),
    removeSignals: () => {
      for (const signal of ["SIGTERM", "SIGINT"]) process.removeListener(signal, onStop);
    },
  });
  const stop = shutdown.stop;
  let signalStopStarted = false;
  const onStop = () => {
    if (signalStopStarted) return;
    signalStopStarted = true;
    const notice = setTimeout(
      () =>
        console.error(JSON.stringify({ event: "backup_shutdown_pending", ...shutdown.snapshot() })),
      10000,
    );
    notice.unref();
    void stop()
      .then(
        (result) => console.log(JSON.stringify({ event: "backup_shutdown", ...result })),
        () => {
          process.exitCode = 1;
          console.error(JSON.stringify({ event: "backup_shutdown", ...shutdown.snapshot() }));
        },
      )
      .finally(() => clearTimeout(notice));
  };
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, onStop);
  try {
    gateway.server.listen(port, bindHost);
    await once(gateway.server, "listening");
    if (closing) throw Error("Backup startup interrupted");
    const target = await next.start();
    if (closing) throw Error("Backup startup interrupted");
    gateway.ready(target);
    startupWrite = (async () => {
      await state.write({ ...(await state.read()), phase: "serving" });
    })();
    await startupWrite;
    if (closing) throw Error("Backup startup interrupted");
    if (env.TRIAL_BACKUP_RUN_ON_START === "true") dispatch();
    if (env.TRIAL_BACKUP_SCHEDULE_ENABLED === "true") {
      dispatch();
      timer = setInterval(dispatch, 60000);
    }
    console.log("Restricted backup supervisor ready; schedule " + (timer ? "enabled" : "disabled"));
    return {
      stop,
      shutdownStatus: shutdown.snapshot,
      observeShutdown: shutdown.observe,
      runOnce: async () => {
        dispatch(true);
        await running;
      },
    };
  } catch {
    await stop();
    throw Error("Backup supervisor startup failed");
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.error("Backup supervisor failed");
    process.exitCode = 1;
  });

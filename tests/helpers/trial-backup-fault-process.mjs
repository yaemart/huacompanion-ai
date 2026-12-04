import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { readFile, writeFile, appendFile, lstat } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { spawn } from "node:child_process";
import http from "node:http";
import { setInterval, clearInterval } from "node:timers";
import path from "node:path";
import pg from "pg";
import { fileURLToPath } from "node:url";
import { main } from "../../scripts/trial-backup-runtime.mjs";
import { nextSupervisor } from "../../scripts/lib/trial-backup-gateway.mjs";

const [mode, work, runID, argument] = process.argv.slice(2);
const script = fileURLToPath(import.meta.url);
let checkpoint = "identity";
try {
  assert.match(runID || "", /^[a-f0-9]{32}$/);
  assert.ok(path.isAbsolute(work));
  const stat = await lstat(work);
  assert.ok(stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o077));
  const marker = JSON.parse(await readFile(path.join(work, "case.json"), "utf8"));
  assert.equal(marker.runID, runID);
  if (mode === "business") {
    const server = http.createServer((_req, res) => res.end("fictional service"));
    server.listen(Number(argument), "127.0.0.1");
    await appendFile(path.join(work, "business-pids"), process.pid + "\n", { mode: 0o600 });
    const stop = () => {
      server.closeAllConnections();
      server.close(() => process.exit(0));
    };
    process.on("SIGTERM", stop);
    process.on("disconnect", stop);
  } else if (mode === "dump") {
    await writeFile(path.join(work, "capture-ready"), String(process.pid), { mode: 0o600 });
    process.on("SIGTERM", async () => {
      if (marker.scenario === "capture-delayed") {
        await writeFile(path.join(work, "capture-term"), "pending", { mode: 0o600 });
        await new Promise((resolve) => {
          const timer = setInterval(async () => {
            if (
              await fs.access(path.join(work, "release-capture")).then(
                () => true,
                () => false,
              )
            ) {
              clearInterval(timer);
              resolve();
            }
          }, 10);
        });
      }
      process.exit(0);
    });
    const parent = process.ppid;
    setInterval(() => {
      if (process.ppid !== parent) process.exit(0);
    }, 100);
  } else if (mode === "runtime") {
    assert.ok(process.connected);
    process.channel?.unref();
    const owner = JSON.parse(await readFile(path.join(path.dirname(work), "owner.json"), "utf8"));
    assert.equal(owner.parentPID, process.ppid);
    assert.equal(owner.runID, runID);
    assert.equal(owner.pgdata, path.join(path.dirname(work), "pgdata"));
    assert.equal(marker.pgdata, owner.pgdata);
    assert.equal(marker.systemID, owner.systemID);
    assert.equal(owner.role, "fault_" + runID.slice(0, 16));
    const target = new URL(marker.databaseURL);
    assert.match(target.pathname, /^\/fault_[a-f0-9]{24}$/);
    assert.equal(
      marker.databaseURL,
      `postgresql://${owner.role}@127.0.0.1:${owner.port}${target.pathname}?sslmode=disable`,
    );
    assert.equal(process.env.DATABASE_URL, marker.databaseURL);
    const check = new pg.Client({
      connectionString: marker.databaseURL,
      connectionTimeoutMillis: 2000,
      statement_timeout: 2000,
      query_timeout: 3000,
    });
    await check.connect();
    try {
      const r = (
        await check.query(
          "SELECT current_setting('data_directory') AS dir, system_identifier::text AS id FROM pg_control_system()",
        )
      ).rows[0];
      assert.equal(r.dir, marker.pgdata);
      assert.equal(r.id, marker.systemID);
      assert.equal((await check.query("SELECT run_id FROM fault_identity")).rows[0].run_id, runID);
    } finally {
      await check.end();
    }
    if (marker.scenario === "db-close-failure") {
      const realEnd = pg.Client.prototype.end;
      pg.Client.prototype.end = function (...args) {
        const ended = realEnd.apply(this, args);
        return this.connectionParameters.application_name === "hua-trial-backup"
          ? Promise.resolve(ended).then(() => {
              throw Error("fictional database close uncertainty");
            })
          : ended;
      };
    }
    if (marker.scenario === "startup-write") {
      const rename = fs.rename;
      fs.rename = async (...args) => {
        await rename(...args);
        await writeFile(path.join(work, "startup-write-ready"), "held", { mode: 0o600 });
        while (
          !(await fs.access(path.join(work, "release-startup")).then(
            () => true,
            () => false,
          ))
        )
          await new Promise((resolve) => setTimeout(resolve, 10));
      };
      syncBuiltinESMExports();
    }
    if (
      ["lock-cleanup-failure", "bundle-cleanup-failure", "capture-cleanup-failure"].includes(
        marker.scenario,
      )
    ) {
      const unlink = fs.unlink;
      const remove = fs.rm;
      fs.unlink = async (...args) => {
        if (marker.scenario === "lock-cleanup-failure" && String(args[0]).endsWith("/run.lock"))
          throw Error("fictional secret unlink failure");
        return unlink(...args);
      };
      fs.rm = async (...args) => {
        if (
          marker.scenario !== "lock-cleanup-failure" &&
          String(args[0]).includes("/hua-trial-backup-")
        )
          throw Error("fictional secret bundle cleanup failure");
        return remove(...args);
      };
      syncBuiltinESMExports();
    }
    let parentDisconnected = false;
    process.on("disconnect", () => {
      parentDisconnected = true;
      process.exitCode = 1;
      process.emit("SIGTERM");
    });
    const app = await main(process.env, {
      bindHost: "127.0.0.1",
      internalPort: marker.internalPort,
      createNext: (options) => {
        checkpoint = "internal-port";
        assert.equal(options.internalPort, marker.internalPort, "controlled internal port binding");
        const real = nextSupervisor({
          ...options,
          spawnProcess: (_command, _args, config) =>
            spawn(
              process.execPath,
              [script, "business", work, runID, String(options.internalPort)],
              { ...config, stdio: ["ignore", "ignore", "ignore", "ipc"] },
            ),
        });
        let starts = 0;
        return {
          ...real,
          start: async () => {
            if (marker.scenario === "resume-failure" && starts++ > 0)
              throw Error("fictional resume refusal");
            return real.start();
          },
        };
      },
      createStore: () => ({
        async putIfAbsent(_key, _bytes, signal) {
          await writeFile(path.join(work, "publish-ready"), "held", { mode: 0o600 });
          if (marker.scenario === "db-close-failure") throw Error("fictional publish failure");
          if (marker.scenario === "hung") return new Promise(() => {});
          return new Promise((_resolve, reject) => {
            const abort = () => reject(Error("fictional upload interrupted"));
            signal.addEventListener("abort", abort, { once: true });
            if (signal.aborted) abort();
          });
        },
        async get() {
          throw Error("unexpected read");
        },
        async putIndex() {
          await writeFile(path.join(work, "unexpected-index"), "bad");
        },
        close: () => {
          if (marker.scenario === "close-failure") throw Error("fictional secret close failure");
          return writeFile(path.join(work, "store-closed"), "closed", { mode: 0o600 });
        },
      }),
    });
    if (parentDisconnected) {
      await app.stop();
      throw Error("Owned fixture parent disconnected");
    }
    checkpoint = "serving";
    process.on("message", async (message) => {
      if (message.runID !== runID) return;
      if (message.command === "run") void app.runOnce().catch(() => {});
      if (message.command === "observe") {
        const same = app.stop() === app.stop();
        const status = await app.observeShutdown(20);
        if (process.connected) process.send({ event: "observed", same, status });
      }
    });
    process.channel?.unref();
    process.send({ event: "ready" });
  } else throw Error();
} catch {
  console.error("Fault fixture failed at " + checkpoint);
  process.exitCode = 1;
}

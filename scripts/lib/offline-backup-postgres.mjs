import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, realpath } from "node:fs/promises";
import { once } from "node:events";
import path from "node:path";
import pg from "pg";
import {
  checkedPath,
  privateDirectory,
  readPrivate,
  writePrivate,
  ownedSpace,
  appendPrivate,
} from "./offline-backup-files.mjs";
import { runOffline } from "./offline-backup-process.mjs";

export async function startOfflinePostgres({ parent, bin, signal = AbortSignal.timeout(300000) }) {
  if (typeof bin !== "string" || !path.isAbsolute(bin))
    throw Error("Offline PG directory rejected");
  // Homebrew's opt directory is a version alias; pin its canonical target once.
  bin = await realpath(bin);
  const tools = ["initdb", "postgres", "pg_controldata", "pg_restore", "pg_dump"];
  const env = {
    PATH: bin,
    LANG: "C",
    LC_ALL: "C",
    PGPASSFILE: "/dev/null",
    PGCONNECT_TIMEOUT: "5",
  };
  for (const name of tools) {
    const st = await checkedPath(path.join(bin, name));
    if (!st.isFile()) throw Error("Offline PG executable rejected");
    const version = await runOffline(path.join(bin, name), ["--version"], {
      env,
      signal,
      limit: 4096,
    });
    if (!/\(PostgreSQL\) 15\./.test(version.toString())) throw Error("Offline PG15 required");
  }
  const work = await ownedSpace(parent, "pg-", 1024 * 1024 * 1024);
  const pgdata = path.join(work.directory, "pgdata");
  const socket = await mkdtemp(path.join(await realpath("/tmp"), "hua-offline-sock-"));
  const socketStat = await privateDirectory(socket);
  const nonce = randomBytes(16).toString("hex");
  const role = "offline_" + nonce;
  const password = randomBytes(32).toString("hex");
  const pwfile = path.join(work.directory, "password");
  await writePrivate(pwfile, password);
  const run = (name, args, options = {}) => {
    if (!tools.includes(name)) throw Error("Offline PG command rejected");
    return runOffline(path.join(bin, name), args, {
      env: {
        ...env,
        PGHOST: socket,
        PGPORT: "5432",
        PGUSER: role,
        PGPASSWORD: password,
        PGDATABASE: "postgres",
        PGSSLMODE: "disable",
      },
      signal,
      ...options,
    });
  };
  const client = async () => {
    await work.check();
    const st = await privateDirectory(socket);
    if (st.dev !== socketStat.dev || st.ino !== socketStat.ino)
      throw Error("Offline socket identity changed");
    const c = new pg.Client({
      host: socket,
      port: 5432,
      user: role,
      password,
      database: "postgres",
      ssl: false,
      options: "",
      application_name: "synthetic-offline-restore",
      connectionTimeoutMillis: 2000,
      statement_timeout: 30000,
      query_timeout: 35000,
    });
    try {
      await c.connect();
    } catch {
      await c.end();
      throw Error("Offline PG connection failed");
    }
    return c;
  };
  let child;
  let closed;
  let identity;
  let systemID;
  let stopped = false;
  let logFailed = false;
  const reference = (enabled) => {
    for (const handle of [child, child?.stdout, child?.stderr])
      if (enabled) handle?.ref?.();
      else handle?.unref?.();
  };
  const inspect = async () => {
    const c = await client();
    try {
      const r = (
        await c.query(
          `SELECT current_setting('data_directory') AS dir, current_setting('listen_addresses') AS listen,
             system_identifier::text AS id, pg_postmaster_start_time() AS started FROM pg_control_system()`,
        )
      ).rows[0];
      const pid = (await readPrivate(path.join(pgdata, "postmaster.pid"), 16384))
        .toString()
        .split("\n");
      if (
        r.dir !== pgdata ||
        r.listen !== "" ||
        r.id !== systemID ||
        Number(pid[0]) !== child.pid ||
        pid[1] !== pgdata ||
        !/^\d+$/.test(pid[2])
      )
        throw Error("Offline postmaster identity rejected");
      return { pid: child.pid, epoch: pid[2], started: r.started.toISOString() };
    } finally {
      await c.end();
    }
  };
  const stopOwned = async () => {
    if (stopped) return;
    await work.check();
    const owner = JSON.parse(await readPrivate(path.join(work.directory, "owner.json"), 16384));
    if (owner.nonce !== nonce || owner.systemID !== systemID || owner.pgdata !== pgdata)
      throw Error("Offline owner rejected");
    if (!identity || child.exitCode !== null || child.signalCode !== null)
      throw Error("Offline postmaster exited unexpectedly");
    const current = await inspect();
    if (JSON.stringify(current) !== JSON.stringify(identity))
      throw Error("Offline postmaster changed");
    child.kill("SIGINT");
    let timer;
    const result = await Promise.race([
      closed,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("Offline stop pending")), 10000);
      }),
    ]).finally(() => clearTimeout(timer));
    if (result[0] !== 0) throw Error("Offline stop failed");
    stopped = true;
  };
  const stop = async () => {
    reference(true);
    try {
      await stopOwned();
      if (logFailed) throw Error("Offline private log failed");
    } catch {
      // Refusal never authorizes a signal. Let the CLI exit with retained handoff evidence.
      reference(false);
      throw Error("Offline stop refused or incomplete; verify retained resources");
    }
  };
  try {
    await run("initdb", [
      "-D",
      pgdata,
      "-U",
      role,
      "--auth=scram-sha-256",
      "--pwfile=" + pwfile,
      "--no-locale",
      "-E",
      "UTF8",
    ]);
    const control = await run("pg_controldata", ["-D", pgdata]);
    systemID = /Database system identifier:\s+(\d+)/.exec(control.toString())?.[1];
    if (!systemID) throw Error("Offline system identity missing");
    await writePrivate(
      path.join(work.directory, "owner.json"),
      JSON.stringify({ nonce, pgdata, socket, role, systemID }),
    );
    const logfile = path.join(work.directory, "postgres.log");
    await writePrivate(logfile, Buffer.alloc(0));
    child = spawn(
      path.join(bin, "postgres"),
      ["-D", pgdata, "-h", "", "-k", socket, "-c", "unix_socket_permissions=0700"],
      { env, stdio: ["ignore", "pipe", "pipe"] },
    );
    closed = once(child, "close");
    closed.catch(() => {});
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (bytes) => {
        try {
          appendPrivate(logfile, bytes);
        } catch {
          logFailed = true;
        }
      });
    const until = Date.now() + 10000;
    while (!identity) {
      signal.throwIfAborted();
      if (child.exitCode !== null || Date.now() > until) throw Error("Offline startup failed");
      identity = await inspect().catch(() => undefined);
      if (!identity) await new Promise((resolve) => setTimeout(resolve, 30));
    }
    if (logFailed) throw Error("Offline startup log failed");
    return { directory: work.directory, pgdata, socket, client, run, stop, systemID };
  } catch {
    // Only this held child handle is eligible for startup cleanup, never a disk PID.
    if (child && child.exitCode === null && child.signalCode === null) {
      try {
        await work.check();
        child.kill("SIGINT");
        await closed;
      } catch {
        reference(false);
      }
    }
    throw Error("Offline cluster startup failed");
  }
}

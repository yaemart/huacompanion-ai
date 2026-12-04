import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, lstat, realpath, readFile, writeFile, open } from "node:fs/promises";
import { once } from "node:events";
import http from "node:http";
import path from "node:path";
import pg from "pg";

/** @param {Pick<import('node:events').EventEmitter, 'on' | 'removeListener'>} [host] */
export function faultInterruption(host = process) {
  const controller = new AbortController();
  const stop = () => controller.abort(Error("Owned fault runner interrupted"));
  for (const signal of ["SIGINT", "SIGTERM"]) host.on(signal, stop);
  return {
    signal: controller.signal,
    close: () => {
      for (const signal of ["SIGINT", "SIGTERM"]) host.removeListener(signal, stop);
    },
  };
}

export function faultChildExit(child) {
  const exited =
    child.exitCode !== null || child.signalCode !== null
      ? Promise.resolve([child.exitCode, child.signalCode])
      : once(child, "exit");
  return Promise.all([
    exited,
    ...[child.stdout, child.stderr]
      .filter((stream) => stream && !stream.readableEnded && !stream.destroyed)
      .map((stream) => once(stream, "end")),
  ]).then(([result]) => result);
}

export async function stopFaultChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const closed = faultChildExit(child);
  if (child.connected) child.disconnect();
  child.kill("SIGTERM");
  let timer;
  const graceful = await Promise.race([
    closed.then(() => true),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), 2000);
    }),
  ]).finally(() => clearTimeout(timer));
  if (!graceful) {
    child.kill("SIGKILL");
    await closed;
  }
}

export function assertFaultPostmaster(expected, current) {
  assert.ok(Number.isSafeInteger(expected.pid) && expected.pid > 1);
  assert.match(expected.epoch, /^[0-9]+$/);
  assert.equal(current.pid, expected.pid);
  assert.equal(current.epoch, expected.epoch);
  assert.equal(current.started, expected.started);
}

export async function freeFaultPort() {
  for (;;) {
    const server = http.createServer();
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const port = server.address().port;
    await new Promise((resolve) => server.close(resolve));
    if (![55438, 55443, 10001, 10002].includes(port)) return port;
  }
}
export async function untilFault(test, milliseconds = 10000) {
  const end = Date.now() + milliseconds;
  while (!(await test())) {
    if (Date.now() >= end) throw Error("Fault fixture observation expired");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
export async function faultCluster(root) {
  const bin = process.env.PG_BINDIR || "/opt/homebrew/opt/postgresql@15/bin";
  const env = { PATH: bin + path.delimiter + process.env.PATH, LANG: "C", LC_ALL: "C" };
  const run = (name, args) =>
    execFileSync(path.join(bin, name), args, { env, timeout: 30000, stdio: "pipe" });
  assert.match(run("initdb", ["--version"]).toString(), / 15\./);
  const parent = path.join(root, ".local");
  assert.equal(await realpath(parent), parent);
  const work = await mkdtemp(path.join(parent, "backup-fault-"));
  const socket = await mkdtemp("/tmp/hua-fault-sock-");
  const identity = await lstat(work);
  const runID = randomBytes(16).toString("hex");
  const role = "fault_" + runID.slice(0, 16);
  const port = await freeFaultPort();
  const pgdata = path.join(work, "pgdata");
  const url = (database = "postgres") =>
    `postgresql://${role}@127.0.0.1:${port}/${database}?sslmode=disable`;
  let systemID;
  let postmaster;
  let postmasterClosed;
  let postmasterIdentity;
  const client = async (database = "postgres") => {
    const c = new pg.Client({
      connectionString: url(database),
      application_name: "fault-fixture",
      connectionTimeoutMillis: 2000,
      statement_timeout: 2000,
      query_timeout: 3000,
    });
    await c.connect();
    return c;
  };
  const stop = async () => {
    const st = await lstat(work);
    assert.equal(`${st.dev}:${st.ino}`, `${identity.dev}:${identity.ino}`);
    assert.equal(st.uid, process.getuid());
    assert.equal(await realpath(work), work);
    const owner = JSON.parse(await readFile(path.join(work, "owner.json"), "utf8"));
    assert.equal(owner.runID, runID);
    let exists = true;
    try {
      await lstat(path.join(pgdata, "postmaster.pid"));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      exists = false;
    }
    if (!exists) return;
    assert.ok(postmasterIdentity && postmaster.exitCode === null && postmaster.signalCode === null);
    const pidfile = (await readFile(path.join(pgdata, "postmaster.pid"), "utf8")).split("\n");
    const c = await client();
    try {
      const r = (
        await c.query(
          "SELECT current_setting('data_directory') AS dir, system_identifier::text AS id, pg_postmaster_start_time() AS started FROM pg_control_system()",
        )
      ).rows[0];
      assert.equal(r.dir, pgdata);
      assert.equal(r.id, systemID);
      assert.equal(pidfile[1], pgdata);
      assertFaultPostmaster(postmasterIdentity, {
        pid: Number(pidfile[0]),
        epoch: pidfile[2],
        started: r.started.toISOString(),
      });
    } finally {
      await c.end();
    }
    // Signal only the ChildProcess started here, never a PID read from disk.
    postmaster.kill("SIGINT");
    let timer;
    await Promise.race([
      postmasterClosed,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("Owned postmaster stop pending")), 10000);
      }),
    ]).finally(() => clearTimeout(timer));
  };
  try {
    run("initdb", ["-D", pgdata, "-U", role, "-A", "trust", "--no-locale", "-E", "UTF8"]);
    systemID = /Database system identifier:\s+(\d+)/.exec(
      run("pg_controldata", ["-D", pgdata]).toString(),
    )?.[1];
    assert.ok(systemID);
    await writeFile(
      path.join(work, "owner.json"),
      JSON.stringify({ runID, pgdata, port, role, systemID, parentPID: process.pid }),
      { flag: "wx", mode: 0o600 },
    );
    const log = await open(path.join(work, "pg.log"), "wx", 0o600);
    try {
      postmaster = spawn(
        path.join(bin, "postgres"),
        ["-D", pgdata, "-h", "127.0.0.1", "-p", String(port), "-k", socket],
        { env, stdio: ["ignore", log.fd, log.fd] },
      );
      postmasterClosed = once(postmaster, "close");
      postmasterClosed.catch(() => {});
    } finally {
      await log.close();
    }
    await untilFault(async () => {
      if (postmaster.exitCode !== null) throw Error("Owned postmaster startup failed");
      const c = await client().catch(() => undefined);
      if (!c) return false;
      try {
        const r = (
          await c.query(
            "SELECT current_setting('data_directory') AS dir, system_identifier::text AS id, pg_postmaster_start_time() AS started FROM pg_control_system()",
          )
        ).rows[0];
        assert.equal(r.dir, pgdata);
        assert.equal(r.id, systemID);
        const pidfile = (await readFile(path.join(pgdata, "postmaster.pid"), "utf8")).split("\n");
        assert.equal(Number(pidfile[0]), postmaster.pid);
        postmasterIdentity = {
          pid: postmaster.pid,
          epoch: pidfile[2],
          started: r.started.toISOString(),
        };
        return true;
      } finally {
        await c.end();
      }
    });
    return { work, runID, role, port, pgdata, systemID, url, client, stop, bin };
  } catch {
    if (postmasterIdentity) await stop();
    else if (postmaster && postmaster.exitCode === null && postmaster.signalCode === null) {
      postmaster.kill("SIGINT");
      await postmasterClosed;
    }
    throw Error("Disposable fault cluster failed");
  }
}

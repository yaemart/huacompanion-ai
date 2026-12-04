import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, lstat, realpath, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import pg from "pg";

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
    const c = await client();
    try {
      const r = (
        await c.query(
          "SELECT current_setting('data_directory') AS dir, system_identifier::text AS id FROM pg_control_system()",
        )
      ).rows[0];
      assert.equal(r.dir, pgdata);
      assert.equal(r.id, systemID);
    } finally {
      await c.end();
    }
    run("pg_ctl", ["-D", pgdata, "-m", "fast", "-w", "stop"]);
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
    run("pg_ctl", [
      "-D",
      pgdata,
      "-l",
      path.join(work, "pg.log"),
      "-o",
      `-h 127.0.0.1 -p ${port} -k ${socket}`,
      "-w",
      "start",
    ]);
    return { work, runID, role, port, pgdata, systemID, url, client, stop, bin };
  } catch {
    if (systemID) await stop();
    throw Error("Disposable fault cluster failed");
  }
}

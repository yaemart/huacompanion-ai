import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { offlineFixture } from "./offline-backup-fixture.mjs";
import { materialize } from "../../scripts/lib/offline-backup-package.mjs";

export async function interruptOfflineRestore({ source, client, parent, files, bin }) {
  await client.query(`CREATE FUNCTION offline_sleep() RETURNS boolean LANGUAGE plpgsql AS $$
    BEGIN
      IF current_setting('application_name') = 'pg_restore' THEN PERFORM pg_sleep(60); END IF;
      RETURN true;
    END $$;
    ALTER TABLE facts ADD CONSTRAINT offline_sleep_check CHECK(offline_sleep());`);
  const fixture = await offlineFixture({
    ...files,
    "database.dump": await source.run("pg_dump", ["--format=custom", "--no-owner", "--no-acl"]),
  });
  const bundle = await materialize({
    approval: fixture.approval,
    input: fixture.root,
    parent: fixture.parent,
  });
  const before = new Set(await readdir(parent));
  const child = spawn(
    process.execPath,
    [
      path.resolve("scripts/backup-restore.mjs"),
      "--bundle",
      bundle.directory,
      "--parent",
      parent,
      "--pg-bin",
      bin,
    ],
    { env: { PATH: path.dirname(process.execPath) }, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout.on("data", (b) => {
    output += b;
  });
  child.stderr.resume();
  const closed = once(child, "close");
  let observer;
  let directory;
  let pgdir;
  let ready = false;
  try {
    const deadline = Date.now() + 15000;
    while (!ready && Date.now() < deadline && child.exitCode === null) {
      directory = (await readdir(parent)).find((n) => !before.has(n) && n.startsWith("restore-"));
      if (directory) {
        const root = path.join(parent, directory);
        pgdir = (await readdir(root)).find((n) => n.startsWith("pg-"));
        if (pgdir && !observer) {
          const work = path.join(root, pgdir);
          try {
            const owner = JSON.parse(await readFile(path.join(work, "owner.json"), "utf8"));
            observer = new pg.Client({
              host: owner.socket,
              port: 5432,
              user: owner.role,
              password: await readFile(path.join(work, "password"), "utf8"),
              database: "postgres",
              ssl: false,
              connectionTimeoutMillis: 1000,
            });
            await observer.connect();
            const id = (
              await observer.query("SELECT system_identifier::text AS id FROM pg_control_system()")
            ).rows[0].id;
            assert.equal(id, owner.systemID);
          } catch {
            await observer?.end();
            observer = undefined;
          }
        }
        if (observer)
          ready = (
            await observer.query(
              "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='pg_restore' AND wait_event='PgSleep') AS ready",
            )
          ).rows[0].ready;
      }
      if (!ready) await new Promise((resolve) => setTimeout(resolve, 30));
    }
    assert.equal(ready, true, "restore must be synchronously observed inside pg_sleep");
  } finally {
    await observer?.end();
    if (child.exitCode === null) child.kill("SIGTERM");
  }
  let timer;
  const [code] = await Promise.race([
    closed,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error("offline SIGTERM pending; evidence retained")), 15000);
    }),
  ]).finally(() => clearTimeout(timer));
  assert.equal(code, 1);
  assert.equal(output, "");
  const work = path.join(parent, directory);
  assert.ok(!(await readdir(work)).includes("SUCCESS"));
  assert.ok(!(await readdir(path.join(work, pgdir, "pgdata"))).includes("postmaster.pid"));
  console.log(
    "PASS real restore CLI SIGTERM at observed pg_restore wait: nonzero, no success, owned PG stopped",
  );
}

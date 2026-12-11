import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join, resolve } from "node:path";
import pg from "pg";
import {
  captureCrmAccessRestore,
  restoreCrmAccess,
} from "../../scripts/lib/customer-access-restore.mjs";
import { databaseFingerprints } from "./database-fingerprints";

async function afterRead(
  path: string,
  change: () => Promise<unknown>,
  work: () => Promise<unknown>,
) {
  const original = fs.open;
  let fired = false;
  fs.open = new Proxy(original, {
    async apply(fn, self, args) {
      const handle = await Reflect.apply(fn, self, args);
      if (args[0] === path && !fired) {
        fired = true;
        const close = handle.close.bind(handle);
        handle.close = async () => {
          await close();
          await change();
        };
      }
      return handle;
    },
  });
  syncBuiltinESMExports();
  try {
    await work();
  } finally {
    fs.open = original;
    syncBuiltinESMExports();
  }
  assert.equal(fired, true, "real file read synchronization point must run");
}

/** Runs only after the caller verified the parent's random source ownership. */
export async function restoreReviewCases(sourceURL: string, filename: string, bytes: Buffer) {
  const maintenance = new URL(sourceURL);
  maintenance.pathname = "/postgres";
  const owner = new pg.Client({ connectionString: maintenance.toString() });
  const source = new pg.Client({ connectionString: sourceURL });
  await owner.connect();
  await source.connect();
  const originalMarker = (
    await source.query(
      "SELECT shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()",
    )
  ).rows[0].marker;
  const before = await databaseFingerprints(source);
  const failures: string[] = [];
  const cases = [
    "live-change",
    "media-race",
    "directory-race",
    "target-marker",
    "target-table",
    "target-enum",
    "target-collation",
    "target-function",
    "target-schema",
    "extra-top",
    "extra-ops",
    "restore-failure",
  ];
  try {
    for (const name of cases) {
      const runID = randomBytes(16).toString("hex");
      const targetURL = new URL(sourceURL);
      targetURL.pathname = "/hua_crm_test_" + randomUUID().replaceAll("-", "");
      const targetName = targetURL.pathname.slice(1);
      const root = resolve(".local/crm-access-restore-" + runID);
      const input = { sourceURL, targetURL: targetURL.toString(), runID, root };
      let created = false;
      const target = new pg.Client({ connectionString: targetURL.toString() });
      try {
        await owner.query(`CREATE DATABASE "${targetName}"`);
        created = true;
        for (const url of [new URL(sourceURL), targetURL])
          await owner.query(
            `COMMENT ON DATABASE "${url.pathname.slice(1)}" IS 'hua-crm-restore:${runID}'`,
          );
        await target.connect();
        await fs.mkdir(root, { mode: 0o700 });
        await fs.mkdir(join(root, "source-media"), { mode: 0o700 });
        await fs.writeFile(join(root, "source-media", filename), bytes, { mode: 0o600 });
        const empty = await databaseFingerprints(target);
        if (name === "live-change") {
          const q = pg.Client.prototype.query;
          let changed = false;
          pg.Client.prototype.query = new Proxy(q, {
            apply(fn, client, args) {
              const result = Reflect.apply(fn, client, args);
              if (
                client.database === new URL(sourceURL).pathname.slice(1) &&
                args[0] === "SELECT filename FROM content_media" &&
                !changed
              ) {
                changed = true;
                return Promise.resolve(result).then(async (r) => {
                  await source.query(
                    "UPDATE service_cases SET title=title || ' persistent change'",
                  );
                  return r;
                });
              }
              return result;
            },
          });
          try {
            await assert.rejects(() => captureCrmAccessRestore(input), /source changed/i);
          } finally {
            pg.Client.prototype.query = q;
            await source.query(
              "UPDATE service_cases SET title=left(title,length(title)-length(' persistent change'))",
            );
          }
          assert.equal(changed, true);
        } else {
          const proof = await captureCrmAccessRestore(input);
          const archive = join(root, "archive");
          if (name.startsWith("target-") && !["target-marker", "target-table"].includes(name)) {
            const sql =
              name === "target-enum"
                ? "CREATE TYPE restore_enum AS ENUM ('keep')"
                : name === "target-collation"
                  ? "CREATE COLLATION restore_collation (provider=libc, locale='C')"
                  : name === "target-function"
                    ? "CREATE FUNCTION restore_fn() RETURNS int LANGUAGE SQL AS 'SELECT 1'"
                    : "CREATE SCHEMA restore_schema";
            await target.query(sql);
            await assert.rejects(() => restoreCrmAccess(input, proof));
          } else if (name === "extra-top" || name === "extra-ops") {
            await fs.writeFile(
              join(archive, ...(name === "extra-ops" ? ["media", ".backup-ops"] : ["extra"])),
              "untracked",
            );
            await assert.rejects(() => restoreCrmAccess(input, proof));
          } else if (name === "restore-failure") {
            const q = pg.Client.prototype.query;
            let checked = 0;
            pg.Client.prototype.query = new Proxy(q, {
              apply(fn, client, args) {
                const r = Reflect.apply(fn, client, args);
                if (
                  client.database === targetName &&
                  typeof args[0] === "string" &&
                  args[0].includes("FROM pg_class") &&
                  ++checked === 2
                )
                  return Promise.resolve(r).then(async (rows) => {
                    await target.query("CREATE TABLE service_cases (sentinel text)");
                    return rows;
                  });
                return r;
              },
            });
            try {
              // A fast pg_restore failure may close stdin before the dump has finished piping.
              await assert.rejects(
                () => restoreCrmAccess(input, proof),
                /Backup (?:subprocess failed|input rejected)/i,
              );
            } finally {
              pg.Client.prototype.query = q;
            }
            assert.equal(checked, 2);
            assert.deepEqual(
              (await databaseFingerprints(target)).map((r) => r.table),
              ["service_cases"],
            );
            await fs.rm(join(root, "restored-media"), { recursive: true });
            await target.query("DROP TABLE service_cases");
            await assert.rejects(() => restoreCrmAccess(input, proof), /proof/i);
          } else {
            const file =
              name === "media-race"
                ? join(archive, "media", filename)
                : join(archive, "database.dump");
            await afterRead(
              file,
              async () => {
                if (name === "media-race") await fs.writeFile(file, Buffer.alloc(bytes.length));
                else if (name === "directory-race") {
                  const held = join(root, "held-archive");
                  await fs.rename(archive, held);
                  await fs.cp(held, archive, { recursive: true });
                } else if (name === "target-marker")
                  await owner.query(`COMMENT ON DATABASE "${targetName}" IS 'different-run'`);
                else await target.query("CREATE TABLE sentinel (value int)");
              },
              async () => {
                await assert.rejects(() => restoreCrmAccess(input, proof));
                const actual = await databaseFingerprints(target);
                assert.deepEqual(
                  actual,
                  name === "target-table"
                    ? [
                        {
                          table: "sentinel",
                          columns: ["value"],
                          count: "0",
                          hash: "d41d8cd98f00b204e9800998ecf8427e",
                        },
                      ]
                    : empty,
                );
              },
            );
          }
          if (name !== "restore-failure")
            await assert.rejects(() => fs.stat(join(root, "restored-media")), /ENOENT/);
        }
        assert.deepEqual(await databaseFingerprints(source), before);
        console.log("PASS D4a review " + name);
      } catch (error) {
        failures.push(name + ": " + (error instanceof Error ? error.message : "failure"));
      } finally {
        await target.end();
        if (created) await owner.query(`DROP DATABASE "${targetName}" WITH (FORCE)`);
      }
    }
  } finally {
    await owner.query(
      `COMMENT ON DATABASE "${new URL(sourceURL).pathname.slice(1)}" IS '${originalMarker}'`,
    );
    await source.end();
    await owner.end();
  }
  assert.deepEqual(failures, []);
}

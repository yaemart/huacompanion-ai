import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import type { Payload } from "payload";
import type pg from "pg";
import type { MigrateUpArgs } from "@payloadcms/db-postgres";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import { up, down } from "../../src/migrations/20261204_150000_capability_operations";
import { capabilityFixture } from "./capability-fixtures";
import { databaseFingerprints } from "./database-fingerprints";

export async function capabilityMigration(
  p: Payload,
  db: pg.Client,
  refs: { admin: number; owner: number; team: number },
) {
  const old = await p.create({
    collection: "provider-capabilities",
    context: { capabilityWriteToken },
    data: {
      ...capabilityFixture(),
      team: refs.team,
      staff: refs.owner,
      owner: refs.owner,
      checkedBy: refs.admin,
      backup: null,
      revision: 7,
    },
  });
  const args = { db: { execute: (sql: string) => db.query(sql) } } as unknown as MigrateUpArgs;
  const baseline = (await databaseFingerprints(db)).filter(
    (row) => row.table !== "capability_operations",
  );
  await down(args);
  assert.equal(
    (await db.query("SELECT to_regclass('public.capability_operations') AS name")).rows[0].name,
    null,
  );
  assert.equal(
    (await p.findByID({ collection: "provider-capabilities", id: old.id, depth: 0 })).revision,
    7,
  );
  await up(args);
  await down(args);
  await up(args);
  assert.deepEqual(
    await databaseFingerprints(db, baseline),
    baseline,
    "upgrade preserves all PR202 capability rows and old columns",
  );
  const keys = (
    await db.query(
      "SELECT confdeltype FROM pg_constraint WHERE conrelid='capability_operations'::regclass AND contype='f'",
    )
  ).rows;
  assert.equal(keys.length, 3);
  assert.ok(keys.every((row) => row.confdeltype === "r"));
  return async () => {
    const before = await databaseFingerprints(db);
    await assert.rejects(() => down(args), /Preserve capability receipts/);
    assert.deepEqual(await databaseFingerprints(db), before);
    execFileSync(process.execPath, ["node_modules/payload/bin.js", "migrate"], {
      env: { ...process.env, APP_ENV: "migration-test" },
      stdio: "pipe",
      timeout: 120000,
    });
    assert.deepEqual(
      await databaseFingerprints(db),
      before,
      "repeat registered migration runner changes no rows",
    );
    console.log(
      "PASS capability operations empty rollback/PR202 upgrade, three RESTRICT references, nonempty history refusal and repeat migration fingerprints",
    );
  };
}

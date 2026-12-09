import assert from "node:assert/strict";
import pg from "pg";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { up } from "../../src/migrations/20261209_110000_quote_v3_cost_storage";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  assert.ok((await db.query("SELECT id FROM service_quotes WHERE line_format=3")).rowCount);
  assert.ok((await db.query("SELECT id FROM service_quote_catalog_links")).rowCount);
  assert.equal(
    (await db.query("SELECT to_regclass('service_quote_cost_snapshots') AS t")).rows[0].t,
    null,
  );
  const before = await databaseFingerprints(db);
  for (let i = 0; i < 2; i++) {
    await db.query("BEGIN");
    try {
      await assert.rejects(
        () => up({ db: { execute: (sql: string) => db.query(sql) } } as never),
        (error: unknown) => {
          const e = error as { code: string; message: string };
          assert.equal(e.code, "23514");
          assert.match(e.message, /forward private-row repair/);
          return true;
        },
      );
    } finally {
      await db.query("ROLLBACK");
    }
    assert.deepEqual(await databaseFingerprints(db), before);
  }
  console.log(
    "PASS committed predecessor format3 missing costs blocks upgrade, repeated refusal preserves every row",
  );
} finally {
  await db.end();
}

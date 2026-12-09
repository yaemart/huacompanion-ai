import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
assertCrmTarget(process.env.DATABASE_URL ?? "");
assert.equal(process.env.HUA_DEMO_SCHEMA_PUSH, "false", "manual migrations own quote constraints");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  assert.equal(
    (await db.query("SELECT count(*)::int n FROM pg_constraint WHERE conname='quote_v3_metadata'"))
      .rows[0].n,
    1,
  );
  const fk = (
    await db.query(`SELECT confdeltype,condeferrable,condeferred FROM pg_constraint
    WHERE conrelid='service_quote_cost_snapshots'::regclass
    AND confrelid='service_quote_catalog_links'::regclass`)
  ).rows;
  assert.deepEqual(fk, [{ confdeltype: "r", condeferrable: true, condeferred: true }]);
  assert.equal(
    (
      await db.query(`SELECT count(*)::int n FROM pg_constraint
    WHERE conrelid='service_quote_cost_snapshots'::regclass AND contype='c'`)
    ).rows[0].n,
    1,
  );
  assert.equal(
    (
      await db.query(`SELECT count(*)::int n FROM pg_trigger WHERE tgname IN
    ('quote_v3_private_complete','quote_v3_link_complete','quote_v3_cost_complete') AND tgenabled='O'`)
    ).rows[0].n,
    3,
  );
  if (process.argv.includes("seed")) {
    await p.create({
      collection: "staff",
      context: { allowLocalStaffSetup: true },
      data: {
        name: "Fictional migrated bootstrap admin",
        email: `${randomUUID()}@example.invalid`,
        password: randomUUID(),
        role: "admin",
        active: true,
      },
    });
    writeFileSync(
      ".local/quote-boot-fingerprints.json",
      JSON.stringify(await databaseFingerprints(db)),
    );
  } else {
    assert.deepEqual(
      await databaseFingerprints(db),
      JSON.parse(readFileSync(".local/quote-boot-fingerprints.json", "utf8")),
    );
  }
  console.log(
    "PASS migrated local initialization/restart retains private CHECK/FK/deferred triggers and every row",
  );
} finally {
  await p.destroy();
  await db.end();
}
process.exit(0);

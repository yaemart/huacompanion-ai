import assert from "node:assert/strict";
import pg from "pg";
import { quotePrivateFixture } from "../helpers/quote-private-fixture";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const migration = await import("../../src/migrations/20261209_140000_quote_v3_evidence");
  const args = { db: { execute: (s: string) => db.query(s) } } as never;
  await migration.down(args);
  const f = await quotePrivateFixture(p);
  const { quoteV3StorageSession } = await import("../../src/cms/business/quote-v3-trusted");
  const b = await f.transaction(async (req) => {
    const b = await f.reserved(req);
    await f.save(req, b);
    const r = b.lines[0].reference;
    Reflect.set(r, "responsibilitySources", null);
    const session = await quoteV3StorageSession(p, req);
    await session.execute("SELECT set_config('hua.quote_v3_link','on',true)");
    await p.db.create({
      collection: "service-quote-catalog-links",
      req,
      data: {
        quote: b.quote.id,
        lineId: b.lines[0].lineId,
        team: b.teamID,
        price: r.priceID,
        capability: r.capabilityID,
        staff: r.subjectID,
        provider: null,
        definition: r,
      },
    });
    await session.execute("SELECT set_config('hua.quote_v3_cost','on',true)");
    await p.db.create({
      collection: "service-quote-cost-snapshots",
      req,
      data: {
        quote: b.quote.id,
        lineId: b.lines[0].lineId,
        costVersion: null,
        definition: null,
        snapshot: b.lines[0].cost,
      },
    });
    return b;
  });
  assert.equal(
    (
      await db.query(
        "SELECT definition->'responsibilitySources' r FROM service_quote_catalog_links WHERE quote_id=$1",
        [b.quote.id],
      )
    ).rows[0].r,
    null,
  );
  const before = await databaseFingerprints(db);
  await db.query("BEGIN");
  try {
    await assert.rejects(() => migration.up(args), /forward evidence repair/);
  } finally {
    await db.query("ROLLBACK");
  }
  assert.deepEqual(await databaseFingerprints(db), before);
  assert.equal(
    (await db.query("SELECT to_regclass('service_quote_v3_review_proofs') t")).rows[0].t,
    null,
  );
  assert.equal(
    (await db.query("SELECT to_regprocedure('quote_v3_evidence_state(integer)') f")).rows[0].f,
    null,
  );
  console.log(
    "PASS committed predecessor missing responsibility sources blocks upgrade with zero row changes",
  );
} finally {
  await p.destroy();
  await db.end();
}
process.exit(0);

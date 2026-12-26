import assert from "node:assert/strict";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";

await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-outflow-storage");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const run = process.env.HUA_FINANCE_STORAGE_RUN_ID!;
  const oldReader = async () =>
    (await db.query("SELECT public.finance_storage_owner($1) AS owned", [run])).rows[0].owned;
  assert.equal(await oldReader(), false, "P3a reader accepted the new ledger without a version");
  const { upgrade, verifyFixtureExclusion } = await import("../helpers/finance-storage-fixture");
  const { financeStorage } = await import("../../src/server/finance/storage");
  await upgrade(db, "empty");
  const versioned = async (v: number, token = run) =>
    (await db.query("SELECT public.finance_storage_owner($1,$2) AS owned", [token, v])).rows[0]
      .owned;
  assert.equal(await versioned(2), true);
  assert.equal(await versioned(1), false);
  assert.equal(await versioned(2, "wrong"), false);
  await db.query("BEGIN");
  await db.query("SET LOCAL hua.finance_ledger='2'");
  assert.equal(await oldReader(), false);
  await db.query("ROLLBACK");
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const read = () => financeStorage(p, true, async () => true);
    assert.equal(await read(), true);
    await verifyFixtureExclusion(p, db);
    for (const collection of ["finance-outflows"] as const) {
      await assert.rejects(p.find({ collection, overrideAccess: true }), /受信事务/);
      await assert.rejects(
        p.create({ collection, overrideAccess: true, data: {} as never }),
        /受信事务/,
      );
    }
    await db.query("ALTER TABLE finance_refund_parts RENAME TO missing_parts");
    try {
      assert.equal(await versioned(2), false);
      await assert.rejects(read(), { status: 503 });
    } finally {
      await db.query("ALTER TABLE missing_parts RENAME TO finance_refund_parts");
    }
    assert.equal(await read(), true);
    await db.query("ALTER TABLE finance_outflow_reads RENAME TO missing_reads");
    try {
      await assert.rejects(read(), { status: 503 });
    } finally {
      await db.query("ALTER TABLE missing_reads RENAME TO finance_outflow_reads");
    }
    const next = "20990101_000000_finance_future";
    await db.query("INSERT INTO payload_migrations(name,batch) VALUES($1,999)", [next]);
    try {
      await assert.rejects(read(), { status: 503 });
    } finally {
      await db.query("DELETE FROM payload_migrations WHERE name=$1", [next]);
    }
    console.log("PASS version, missing relation, owner and CMS checks");
    const { runFinanceJourney } = await import("../helpers/finance-journey");
    await runFinanceJourney(p, db, async () => {
      const { resourceFixture } = await import("../helpers/delivery-resource-fixture");
      const { history } = await import("../helpers/finance-history");
      const x = await resourceFixture(p, db, "acceptance", false);
      const old = await history(p, x);
      await upgrade(db, "outflow");
      const { customerDeliveryWorkspace } =
        await import("../../src/server/delivery/amendment-confirm");
      assert.deepEqual(await customerDeliveryWorkspace(p, x.principal, x.source.caseID), old.view);
      assert.equal(await oldReader(), false);
      assert.equal(await versioned(2), true);
    });
    console.log("PASS F20 receipts and dispute across repeat upgrade and restore");
    const { verifyOutflowConstraints } = await import("../helpers/finance-outflow-storage");
    await verifyOutflowConstraints(db, run, read);
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

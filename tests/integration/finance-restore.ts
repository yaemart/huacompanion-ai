import assert from "node:assert/strict";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { financePreflight } from "../helpers/finance-preflight.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
await financePreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { upgrade } = await import("../helpers/finance-storage-fixture");
  await upgrade(db, "empty");
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { resourceFixture } = await import("../helpers/delivery-resource-fixture");
    const x = await resourceFixture(p, db, "acceptance", false, async (f) => {
      await db.query("UPDATE service_cases SET internal_arrangement=$1 WHERE id=$2", [
        "paid · old screenshot, manual verification",
        f.intent.caseID,
      ]);
    });
    const id = x.source.caseID;
    const { history } = await import("../helpers/finance-history");
    const old = await history(p, x);
    assert.equal(old.receipt.status, "confirmed");
    assert.ok(
      Number(
        (
          await db.query("SELECT count(*) FROM service_quote_cost_snapshots WHERE quote_id=$1", [
            x.source.quoteID,
          ])
        ).rows[0].count,
      ) > 0,
    );
    await upgrade(db);
    const { customerDeliveryWorkspace } =
      await import("../../src/server/delivery/amendment-confirm");
    assert.deepEqual(await customerDeliveryWorkspace(p, x.principal, id), old.view);
    const inferredPayments = Number(
      (await db.query("SELECT count(*) FROM finance_payments")).rows[0].count,
    );
    assert.equal(inferredPayments, 0);
    const { allocationFixture } = await import("../helpers/finance-allocate-fixture");
    const a = await allocationFixture(p, db, false, x.f.team);
    const boss = a.f.boss;
    const { previewFundsUpgrade: preview } =
      await import("../../src/server/finance/upgrade-preview");
    const prior = await databaseFingerprints(db);
    const inventory = (await preview(p, boss, 100)).rows;
    const existing = inventory.find((row) => row.caseID === id);
    assert.ok(existing);
    assert.equal(existing.state, "review");
    assert.equal(existing.reason, "missing-terms");
    assert.equal(inventory.find((row) => row.caseID === a.f.caseID)?.state, "signed");
    assert.doesNotMatch(
      JSON.stringify(inventory),
      /old screenshot|paymentID|signature|internal|personID|evidence|costMinor/i,
    );
    assert.match(existing.sourceDigest, /^[a-f0-9]{64}$/);
    const first = await preview(p, boss, 1);
    assert.ok(first.next);
    const resumed = [...first.rows];
    for (let cursor: typeof first.next | null = first.next; cursor;) {
      const page = await preview(p, boss, 1, cursor);
      resumed.push(...page.rows);
      cursor = page.next;
    }
    assert.deepEqual(resumed, inventory);
    await assert.rejects(preview(p, boss, 1, { ...first.next, through: first.next.through + 1 }), {
      status: 400,
    });
    await assert.rejects(preview(p, a.f.independent, 1), { status: 403 });
    await assert.rejects(preview(p, boss, 0), { status: 400 });
    await assert.rejects(preview(p, boss, 101), { status: 400 });
    await assert.rejects(preview(p, boss, 1, { ...first.next, seal: "f".repeat(64) }), {
      status: 400,
    });
    assert.deepEqual(await databaseFingerprints(db), prior);
    const another = await resourceFixture(p, db, "historical");
    assert.ok(another.source.caseID > first.next.through);
    assert.ok(!(await preview(p, boss, 100)).rows.some((r) => r.caseID === another.source.caseID));
    const { financeTermsFixture } = await import("../helpers/finance-terms-fixture");
    const second = await financeTermsFixture(p, db, false, x.f.team);
    await assert.rejects(preview(p, second.boss, 1, first.next), { status: 400 });
    assert.deepEqual((await preview(p, boss, 100, first.next)).rows, inventory.slice(1));
    assert.ok((await preview(p, boss, 100)).rows.some((r) => r.caseID === second.caseID));
    const { quoteConfirmFixture } = await import("../helpers/quote-confirm-fixture");
    const sent = await quoteConfirmFixture(p, false, false, false, undefined, x.f.team);
    const pending = (await preview(p, boss, 100)).rows.find((r) => r.caseID === sent.x.saved.case);
    assert.equal(pending?.reason, "not-confirmed");
    assert.equal(pending.quoteID, sent.x.quote.id);
    assert.equal(pending.quoteRevision, sent.x.quote.revision);
    await a.itemize();
    const cash = await a.pay(200);
    const cmd = await a.command(cash, a.part(0, 0, 60));
    const receipt = await a.send(cmd);
    assert.ok(!("protocol" in receipt), "expected the original allocation receipt");
    const { readFinanceReceipt } = await import("../../src/server/finance/commands");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { readBalances } = await import("../../src/server/finance/balances");
    const status = await financeStorage(p, true, (ctx) => readBalances(ctx, a.f.caseID));
    assert.equal(status.status, "known");
    assert.equal(status.payments[0].unallocated, 140n);
    const itemized = (await preview(p, boss, 100)).rows.find((r) => r.caseID === a.f.caseID);
    assert.equal(itemized?.state, "signed");
    assert.notEqual(
      itemized?.sourceDigest,
      inventory.find((r) => r.caseID === a.f.caseID)?.sourceDigest,
    );
    await assert.rejects(preview(p, boss, 1, first.next), { status: 409 });
    const beforeReplay = await databaseFingerprints(db);
    const { confirmQuoteV3 } = await import("../../src/server/customer/quote-v3-confirm");
    assert.equal((await confirmQuoteV3(p, x.principal, x.confirmation)).duplicate, true);
    assert.deepEqual(await a.send(cmd), receipt);
    assert.deepEqual(
      await readFinanceReceipt(p, { kind: "staff", user: a.f.independent }, cmd.operationKey),
      receipt,
    );
    await assert.rejects(a.send({ ...cmd, batchKey: randomUUID() }), { status: 409 });
    assert.deepEqual(await databaseFingerprints(db), beforeReplay);
    const { verifyFinanceRestore } = await import("../helpers/finance-restore");
    await verifyFinanceRestore(db, { old, receipt, caseID: a.f.caseID }, p, () => a.register(50));
    console.log("PASS FIN10 historical review, repeated upgrade and replay");
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

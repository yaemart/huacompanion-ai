import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { assertRestoreRunner } from "../../scripts/lib/customer-access-restore.mjs";
import { financeRunID } from "../../scripts/lib/finance-target.mjs";
import { checkManifest, inventorySeal, type RestoreCheck } from "./finance-restore";

const { sourceURL, runID } = await assertRestoreRunner({ target: true });
assert.equal(financeRunID(), runID);

const name = new URL(sourceURL).pathname.slice(1);
assert.equal(name, process.env.HUA_FINANCE_RESTORE_DB);
const check: RestoreCheck = JSON.parse(readFileSync(0, "utf8"));
assert.equal(
  process.env.HUA_FINANCE_PURPOSE,
  "recovery" in check ? "finance-outflow-acceptance" : "finance-restore",
);
const db = new pg.Client({ connectionString: sourceURL });
await db.connect();
try {
  const identity = async (oid = check.targetOID) => {
    const { rows } = await db.query(
      `SELECT d.oid::integer oid,delivery_storage_owner($1) AS delivery,finance_storage_owner($1,2) AS finance,
 current_setting('transaction_read_only') AS ro, (SELECT max(id) FROM finance_events) cutoff,
 NOT EXISTS (SELECT 1 FROM pg_db_role_setting s, unnest(s.setconfig) setting
 WHERE s.setdatabase=d.oid AND starts_with(setting,'hua.finance_owner=')) AS locked
 FROM pg_database d WHERE datname=current_database()`,
      [runID],
    );
    assert.deepEqual(rows, [
      {
        oid,
        delivery: true,
        finance: false,
        ro: "on",
        cutoff: check.cutoff,
        locked: true,
      },
    ]);
  };
  await assert.rejects(identity(check.sourceOID), assert.AssertionError);
  await identity();
  await assert.rejects(db.query("DELETE FROM finance_events WHERE false"), { code: "25006" });
  // Bind to the copy only after checking physical identity. No finance writer is activated.
  process.env.HUA_CRM_RESTORE_SOURCE_DB = name;
  const { quoteCommandPreflight } = await import("./quote-command-preflight.mjs");
  await quoteCommandPreflight();
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    checkManifest(check, p.secret);
    assert.throws(
      () => checkManifest({ ...check, signature: "0".repeat(64) }, p.secret),
      assert.AssertionError,
    );
    if ("recovery" in check)
      assert.throws(
        () => checkManifest({ ...check, recovery: { ...check.recovery, checked: [] } }, p.secret),
        assert.AssertionError,
      );
    const verifyInventory = async () =>
      assert.equal(
        await inventorySeal(db, p.secret, check.cutoff),
        check.seal,
        "Restored facts or schema changed",
      );
    await verifyInventory();
    const { financeStorage } = await import("../../src/server/finance/storage");
    await assert.rejects(
      financeStorage(p, false, async () => assert.fail("Finance write allowed")),
      { status: 503 },
    );
    const { readDeliveryTransaction } = await import("../../src/server/delivery/transaction");
    const { deliveryContext } = await import("../../src/server/delivery/resource-transaction");
    const { sql } = await import("@payloadcms/db-postgres");
    const { verifyGrant, signFinanceReceipt } = await import("../../src/server/finance/receipts");
    const { allocationCommand, verifyAllocation } =
      await import("../../src/server/finance/allocation-receipts");
    const { verifiedPayments } = await import("../../src/server/finance/allocation-source");
    const { parseFinance, financeReceipt } = await import("../../src/lib/finance/protocol");
    const { digestCommand, digestTerms } = await import("../../src/lib/finance/digest");
    const { parseTerms } = await import("../../src/lib/finance/terms");
    await readDeliveryTransaction(p, async (req) => {
      const ctx = await deliveryContext(p, req, true);
      const actual = await ctx.query(
        sql`SELECT oid::integer oid FROM pg_database WHERE datname=current_database() AND current_setting('transaction_read_only')='on'`,
      );
      assert.equal(actual.rows[0].oid, check.targetOID);
      if ("recovery" in check) {
        const { verifyCutoff } = await import("./finance-outflow-recovery");
        const outstanding = await verifyCutoff(ctx, check.recovery, check.cutoff);
        assert.deepEqual([...outstanding.values()], [1700]);
        const fake = { ...ctx, p: { ...p, secret: randomUUID() } as typeof p };
        const { signedOutflows } = await import("../../src/server/finance/outflow-history");
        await assert.rejects(signedOutflows(fake, check.recovery.pending[0].caseID), {
          status: 503,
        });
        console.log(
          "PASS G2 fresh read-only PG15: F20, two unknown holds, one post-cutoff proof, one still blocked",
        );
        return;
      }
      const grants = await ctx.query(sql`SELECT id FROM finance_grants ORDER BY id`);
      for (const row of grants.rows) await verifyGrant(ctx, Number(row.id));
      const approvals =
        await ctx.query(sql`SELECT a.command,a.event_id,r.signature,t.joint_digest,t.plan,t.terms_digest FROM finance_term_approvals a
 JOIN finance_receipts r ON r.event_id=a.event_id JOIN finance_terms t ON t.id=a.terms_id`);
      for (const row of approvals.rows) {
        const cmd = parseFinance(row.command);
        assert.equal(cmd.action, "approve-terms");
        const plan = parseTerms(row.plan);
        assert.equal(digestTerms(plan), row.terms_digest);
        assert.equal(cmd.termsDigest, row.terms_digest);
        assert.equal(cmd.jointDigest, row.joint_digest);
        const result = financeReceipt({
          action: cmd.action,
          operationKey: cmd.operationKey,
          objectID: cmd.objectID,
          revision: cmd.termsVersion,
          resultCode: "recorded",
        });
        assert.equal(
          signFinanceReceipt(ctx, cmd, result, cmd.jointDigest, Number(row.event_id)),
          row.signature,
        );
      }
      const payments = await verifiedPayments(ctx, check.caseID);
      assert.equal(payments.length, 1);
      const [payment] = payments;
      const batch = await ctx.query(
        sql`SELECT command,event_id FROM finance_allocation_batches WHERE case_id=${check.caseID} AND payment_id=${payment.id}`,
      );
      assert.equal(batch.rows.length, 1);
      const record = batch.rows[0];
      const cmd = allocationCommand(record.command);
      const event = Number(record.event_id);
      assert.equal(cmd.operationKey, check.receipt.operationKey);
      assert.deepEqual(await verifyAllocation(ctx, cmd, event), check.receipt);
      await assert.rejects(verifyAllocation(ctx, { ...cmd, batchKey: randomUUID() }, event), {
        status: 503,
      });
      const wrongKey = { ...ctx, p: { ...p, secret: randomUUID() } as typeof p };
      await assert.rejects(verifyAllocation(wrongKey, cmd, event), { status: 503 });
      const posted =
        await ctx.query(sql`SELECT sum(a.amount_minor)::text AS total FROM finance_allocations a JOIN finance_allocation_batches b ON b.id=a.batch_id
 WHERE b.event_id=${event}`);
      const total = BigInt(String(posted.rows[0].total));
      assert.equal(
        total,
        cmd.entries.reduce((sum, e) => sum + BigInt(e.amountMinor), 0n),
      );
      assert.deepEqual([payment.principal, total, payment.principal - total], [200n, 60n, 140n]);
      const events = await ctx.query(
        sql`SELECT e.id,e.action,e.input_digest,r.signature FROM finance_events e LEFT JOIN finance_receipts r ON r.event_id=e.id`,
      );
      assert.equal(
        events.rows.length,
        grants.rows.length + approvals.rows.length + payment.events.length + 1,
      );
      assert.ok(events.rows.every((e) => e.signature));
      assert.equal(events.rows.find((e) => e.id === event)?.input_digest, digestCommand(cmd));
    });
    const { authenticateQuoteV3Customer } = await import("../../src/server/customer/quote-v3-auth");
    const { confirmQuoteV3 } = await import("../../src/server/customer/quote-v3-confirm");
    const { customerDeliveryWorkspace, confirmAmendment } =
      await import("../../src/server/delivery/amendment-confirm");
    const { decideDelivery } = await import("../../src/server/delivery/decisions");
    const old = check.old;
    const principal = await authenticateQuoteV3Customer(
      p,
      new Headers({ cookie: "hua-customer=" + old.token }),
    );
    await assert.rejects(customerDeliveryWorkspace(p, principal, old.caseID), { status: 503 });
    assert.equal((await confirmQuoteV3(p, principal, old.confirmation)).duplicate, true);
    assert.deepEqual(await confirmAmendment(p, principal, old.change), old.receipt);
    assert.deepEqual(await decideDelivery(p, principal, old.decision), old.result);
    await identity();
    await verifyInventory();
    if (!("recovery" in check))
      console.log(
        "PASS FIN10 fresh process: old keys, receipts, proof references, 200=60+140, read-only after cutoff",
      );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { sql } from "@payloadcms/db-postgres";
import type { DeliveryContext } from "../../src/server/delivery/resource-transaction";
import { financeStorage } from "../../src/server/finance/storage";
import { signedOutflows } from "../../src/server/finance/outflow-history";
import { verifiedPayments } from "../../src/server/finance/allocation-source";
import { movementEvent } from "../../src/server/finance/transfer-events";
import { allocationCommand, verifyAllocation } from "../../src/server/finance/allocation-receipts";
import { attemptFixture } from "./finance-refund-attempts";
import { databaseFingerprints } from "./database-fingerprints";
import { migrateFinance } from "./finance-storage-fixture";

async function unresolved(p: Payload, db: pg.Client, amount: number) {
  const f = await attemptFixture(p, db, "hundred");
  const approved = await f.approve(amount, 0);
  const part = await approved.part(0);
  const first = part.start(4);
  const started = await f.execute(first);
  const unknown = part.unknown(5);
  const last = await f.execute(unknown);
  assert.deepEqual(await f.execute(first), started);
  const proof = await part.evidence(6);
  const line = (await f.state()).installments[0];
  assert.deepEqual([line.H, line.R], [BigInt(amount), 0n]);
  return {
    expected: { caseID: f.a.f.caseID, amount, started, last, attempt: part.attemptKey },
    async resolve() {
      await f.execute(proof.record);
      await f.review(proof.verify);
      const state = await f.state();
      assert.deepEqual([state.installments[0].H, state.installments[0].R], [0n, BigInt(amount)]);
      assert.deepEqual(await f.execute(first), started);
      const rows = await financeStorage(p, true, (ctx) => signedOutflows(ctx, f.a.f.caseID));
      assert.equal(rows.filter((r) => r.cmd.action === "start-outflow").length, 1);
      const verified = rows.at(-1)!;
      assert.equal(verified.facts.transaction?.attempt_key, part.attemptKey);
      return {
        event: verified.event,
        attempt: part.attemptKey,
        amount: verified.facts.transaction!.amount_minor,
      };
    },
  };
}

export type Recovery = {
  journey: number;
  pending: Awaited<ReturnType<typeof unresolved>>["expected"][];
  checked: { event: number; attempt: string; amount: number }[];
};

// Verify the independent copy without installing any finance write authority.
// Compare signed journal rows and original receipts, not cached browser state.
export async function verifyCutoff(ctx: DeliveryContext, expected: Recovery, cutoff: number) {
  const payments = await verifiedPayments(ctx, expected.journey);
  assert.equal(
    payments.reduce((sum, p) => sum + p.principal, 0n),
    114000n,
  );
  const batches = await ctx.query(sql`SELECT command,event_id FROM finance_allocation_batches
 WHERE case_id=${expected.journey} ORDER BY event_id`);
  assert.equal(batches.rows.length, 2);
  for (const row of batches.rows) {
    const cmd = allocationCommand(row.command);
    const receipt = await verifyAllocation(ctx, cmd, Number(row.event_id));
    assert.equal(receipt.operationKey, cmd.operationKey);
  }
  const moves = await ctx.query(
    sql`SELECT event_id FROM finance_transfer_events WHERE case_id=${expected.journey} ORDER BY event_id`,
  );
  assert.equal(moves.rows.length, 2);
  const movement = await movementEvent(ctx, Number(moves.rows[1].event_id));
  assert.equal(movement.cmd.action, "transfer");
  assert.equal(movement.cmd.entries[0].amountMinor, 70000);
  const pending = await ctx.query(sql`SELECT o.case_id FROM finance_outflows o
 WHERE o.action='mark-outflow-unknown' AND NOT EXISTS(SELECT 1 FROM finance_outflows later
 WHERE later.case_id=o.case_id AND later.command->>'attemptKey'=o.command->>'attemptKey' AND later.event_id>o.event_id) ORDER BY o.event_id`);
  assert.deepEqual(
    pending.rows.map((r) => r.case_id),
    expected.pending.map((r) => r.caseID),
  );
  const outstanding = new Map<string, number>();
  for (const item of expected.pending) {
    const rows = await signedOutflows(ctx, item.caseID);
    const latest = rows.at(-1)!;
    assert.equal(latest.cmd.action, "mark-outflow-unknown");
    assert.equal(latest.cmd.attemptKey, item.attempt);
    assert.deepEqual(latest.receipt, item.last);
    const start = rows.at(-2)!;
    assert.equal(start.cmd.action, "start-outflow");
    assert.deepEqual(start.receipt, item.started);
    assert.equal(start.cmd.attemptKey, item.attempt);
    const { approvalID } = start.cmd.hold;
    const approval = rows.find((r) => r.event === approvalID);
    assert.equal(approval?.facts.refunds?.[0].part.amount_minor, item.amount);
    assert.equal(start.cmd.hold.amountMinor, item.amount);
    assert.equal(rows.filter((r) => r.facts.transaction).length, 0);
    const cash = await verifiedPayments(ctx, item.caseID);
    assert.equal(
      cash.reduce((n, p) => n + p.principal, 0n),
      10000n,
    );
    assert.equal(start.facts.attempt?.amount_minor, item.amount);
    assert.ok(latest.event <= cutoff);
    outstanding.set(item.attempt, item.amount);
  }
  assert.equal(outstanding.size, 2);
  for (const proof of expected.checked) {
    assert.ok(proof.event > cutoff);
    assert.equal(outstanding.get(proof.attempt), proof.amount);
    outstanding.delete(proof.attempt);
  }
  assert.equal(outstanding.size, 2 - expected.checked.length);
  return outstanding;
}

export async function recoveryFixture(p: Payload, db: pg.Client, journey: number) {
  const first = await unresolved(p, db, 3000);
  const second = await unresolved(p, db, 1700);
  const recovery: Recovery = { journey, pending: [first.expected, second.expected], checked: [] };
  const before = await databaseFingerprints(db);
  migrateFinance();
  migrateFinance();
  assert.deepEqual(await databaseFingerprints(db), before);
  const cutoff = Number((await db.query("SELECT max(id) AS id FROM finance_events")).rows[0].id);
  const check = (r: Recovery) => financeStorage(p, true, (ctx) => verifyCutoff(ctx, r, cutoff));
  assert.equal((await check(recovery)).size, 2);
  await assert.rejects(check({ ...recovery, pending: [first.expected] }), assert.AssertionError);
  await assert.rejects(
    check({ ...recovery, pending: [second.expected, first.expected] }),
    assert.AssertionError,
  );
  await assert.rejects(
    check({
      ...recovery,
      pending: [{ ...first.expected, attempt: randomUUID() }, second.expected],
    }),
    assert.AssertionError,
  );
  const run = process.env.HUA_FINANCE_STORAGE_RUN_ID;
  assert.deepEqual(
    (
      await db.query(
        "SELECT finance_storage_owner($1) old,finance_storage_owner($1,1) previous,finance_storage_owner($1,2) current_owner",
        [run],
      )
    ).rows,
    [{ old: false, previous: false, current_owner: true }],
  );
  console.log(
    "PASS G2 frozen source order, missing or mismatched hold rejected, old writer excluded",
  );
  return {
    recovery,
    after: async () => {
      recovery.checked.push(await first.resolve());
    },
  };
}

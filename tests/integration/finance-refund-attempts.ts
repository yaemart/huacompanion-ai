import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";
await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-refund-attempts");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { attemptFixture } = await import("../helpers/finance-refund-attempts");
    const { allocationRace } = await import("../helpers/finance-allocate-fixture");
    const { readRefundAttempt } = await import("../../src/server/finance/commands");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { sql } = await import("@payloadcms/db-postgres");
    const totals = async () =>
      (
        await db.query(`SELECT
    (SELECT count(*) FROM finance_events) events,
    (SELECT count(*) FROM finance_receipts) receipts,
    (SELECT count(*) FROM finance_outflows) outflows,
    (SELECT count(*) FROM finance_outflow_attempts) attempts,
    (SELECT count(*) FROM finance_outflow_transactions) transactions,
    (SELECT count(*) FROM finance_outflow_pending) pending`)
      ).rows[0];
    const working = await attemptFixture(p, db, "working");
    const oldPlan = await working.approve(40000, 0);
    const beforeWork = await oldPlan.part(0);
    const { recordWork } = await import("../../src/server/delivery/execution");
    await recordWork(p, working.a.f.actor, {
      ...working.gate!.execution(4),
      unit: "minute",
      amount: 30,
      performedAt: new Date().toISOString(),
      goal: "unknown",
      summary: "Partial delivery",
      complete: false,
      actionTaken: "Fictional work",
      evidence: "Private work report",
    });
    await assert.rejects(working.execute(beforeWork.start(4)), { status: 409 });

    const adjusted = await attemptFixture(p, db);
    const plan = await adjusted.approve(40000, 0);
    const priorPart = await plan.part(0);
    const { correctionFixture } = await import("../helpers/finance-corrections-fixture");
    const { allocationFixture } = await import("../helpers/finance-allocate-fixture");
    const peer = await allocationFixture(p, db, false, adjusted.a.f.x.f.team);
    const fix = correctionFixture(p, db, adjusted.a, peer);
    await fix.grant(fix.applicant, adjusted.a, "request-correction");
    await fix.grant(fix.reviewer, adjusted.a, "review-correction");
    const sibling = (await adjusted.state()).payments.find((v) => v.unallocated === 10000n)!;
    const debit = await fix.request(
      adjusted.a,
      { objectID: sibling.id, revision: sibling.revision },
      50000,
    );
    await fix.send(debit);
    await assert.rejects(adjusted.execute(priorPart.start(4)), { status: 409 });
    await fix.review(debit);
    await assert.rejects(adjusted.execute(priorPart.start(4)), { status: 409 });
    console.log("PASS attempt rechecks work and principal after sibling reversal");
    const amended = await attemptFixture(p, db, "amended");
    const refund = await amended.approve(70000, 0);
    const remainder = await refund.part(0);
    const beforeStart = (await amended.state()).installments[0];
    assert.equal(beforeStart.retained, 30000n);
    assert.equal(beforeStart.blocked, true);
    await amended.execute(remainder.start(4));

    const combo = await attemptFixture(p, db);
    const combined = await combo.approve(40000, 10000, true);
    const linePart = await combined.part(0);
    await combo.execute(linePart.start(4));
    await combo.execute(linePart.unknown(5));
    await combo.execute(await combined.cancel(1, 6));
    const ledger = await combo.state();
    const released = ledger.payments.find((v) => v.unallocated === 10000n)!;
    const line = ledger.installments[0];
    const allocate = await combo.a.command(
      { objectID: released.id, revision: released.revision },
      combo.a.part(0, 0, 10000, line.lineRevision, line.installmentRevision),
    );
    await combo.a.send(allocate);
    const proof = await linePart.evidence(7);
    await combo.execute(proof.record);
    await combo.review(proof.verify);
    assert.equal((await combo.state()).installments[0].R, 55000n);
    const returnProof = await remainder.evidence(5);
    await amended.execute(returnProof.record);
    await amended.review(returnProof.verify);
    const originalLine = (await amended.state()).installments[0];
    assert.deepEqual(
      [originalLine.retained, originalLine.pendingReview, originalLine.R, originalLine.topUp],
      [30000n, 0n, 70000n, 0n],
    );
    console.log("PASS attempt C11 700 returned on closed installment and other surplus reused");
    const f = await attemptFixture(p, db);
    const { approve, execute, review, check } = f;
    const batch = await approve(40000, 15000);
    const a = await batch.part(0);
    const b = await batch.part(1);
    const first = a.start(4);
    const [winner, loser] = await allocationRace(p)(
      () => execute(first),
      () => execute({ ...first, operationKey: randomUUID(), attemptKey: randomUUID() }),
    );
    assert.ok("value" in winner);
    assert.ok("error" in loser);
    assert.equal(Reflect.get(loser.error as object, "status"), 409);
    assert.deepEqual(await execute(first), winner.value);
    await assert.rejects(execute({ ...b.start(5), attemptKey: a.attemptKey }), { status: 409 });
    const bStart = b.start(5);
    await execute(bStart);
    await execute(b.unknown(6));
    await assert.rejects(execute(await batch.cancel(1, 7)), { status: 409 });
    await assert.rejects(execute({ ...b.start(7), attemptKey: randomUUID() }), { status: 409 });
    await check(55000);
    await assert.rejects(execute(b.unknown(7)), { status: 409 });
    for (const wrong of [
      { account: 8 },
      { at: "2020-01-01T00:00:00.000Z" },
      { at: "2099-01-01T00:00:00.000Z" },
      { patch: { direction: "inbound" } },
      { patch: { payee: { kind: "provider", id: 1 } } },
      { patch: { amountMinor: 1 } },
      { patch: { hold: b.hold } },
      { patch: { attemptKey: randomUUID() } },
    ]) {
      await assert.rejects(execute((await a.evidence(7, wrong)).record), { status: 409 });
    }
    const done = await a.evidence(7, { ref: "AA-001234" });
    await assert.rejects(review(done.fail), { status: 409 });
    await assert.rejects(
      execute({
        ...done.record,
        evidence: { ...done.record.evidence, contentDigest: "0".repeat(64) },
      }),
      { status: 409 },
    );
    await execute(done.record);
    const duplicate = await b.evidence(8, { ref: " aa001234 " });
    await assert.rejects(execute(duplicate.record), { status: 409 });
    await assert.rejects(execute({ ...done.verify, expectedActorID: f.executor }), { status: 403 });
    await assert.rejects(review({ ...done.verify, merchantAccountID: 12 }), { status: 409 });
    const before = await totals();
    await db.query(
      "ALTER TABLE finance_outflow_pending ADD CONSTRAINT rollback_attempt CHECK(purpose<>'supplier') NOT VALID",
    );
    try {
      await assert.rejects(review(done.verify), { status: 503 });
    } finally {
      await db.query("ALTER TABLE finance_outflow_pending DROP CONSTRAINT rollback_attempt");
    }
    assert.deepEqual(await totals(), before);
    await check(55000);
    await db.query(`CREATE FUNCTION bad_attempt_signature() RETURNS trigger LANGUAGE plpgsql AS $$
     BEGIN NEW.signature:=repeat('0',64); RETURN NEW; END $$;
     CREATE TRIGGER bad_attempt_signature BEFORE INSERT ON finance_receipts FOR EACH ROW EXECUTE FUNCTION bad_attempt_signature()`);
    try {
      await assert.rejects(review(done.verify), { status: 503 });
    } finally {
      await db.query(
        "DROP TRIGGER bad_attempt_signature ON finance_receipts; DROP FUNCTION bad_attempt_signature()",
      );
    }
    assert.deepEqual(await totals(), before);
    const verified = await review(done.verify);
    const snapshot = await totals();
    assert.deepEqual(await review(done.verify), verified);
    await assert.rejects(
      review({ ...done.verify, operationKey: randomUUID(), expectedRevision: 9 }),
      { status: 409 },
    );
    await assert.rejects(execute({ ...duplicate.record, expectedRevision: 9 }), { status: 409 });
    assert.deepEqual(await totals(), snapshot);
    await check(15000, 55000);
    const view = await f.overview(batch.objectID);
    assert.deepEqual(
      view.destinations.map((d) => d.status),
      ["verified", "unknown"],
    );
    assert.equal((await readRefundAttempt(p, f.proposer, bStart.operationKey)).status, "unknown");
    assert.ok(!JSON.stringify(view).includes(b.attemptKey));
    assert.ok(!JSON.stringify(view).includes(done.record.reference));
    const impacts = await db.query(
      `SELECT o.command->'refundImpact' AS impact,array_agg(p.purpose ORDER BY p.purpose) AS reasons
      FROM finance_outflows o JOIN finance_outflow_pending p USING(event_id) WHERE o.command->>'attemptKey'=$1 GROUP BY o.id`,
      [a.attemptKey],
    );
    assert.equal(impacts.rows.length, 1);
    assert.deepEqual(impacts.rows[0].reasons, ["commission", "reconciliation", "supplier"]);
    assert.equal(impacts.rows[0].impact.kind, "revenue");
    assert.equal(impacts.rows[0].impact.amountMinor, 40000);
    const last = await b.evidence(9);
    await execute(last.record);
    await review(last.verify);
    await check(0, 70000);
    assert.equal((await f.overview(batch.objectID)).status, "verified");
    console.log(
      "PASS attempt double tab, partial unknown, record uniqueness, atomic posting, final 700 retained 300",
    );

    const g = await attemptFixture(p, db);
    const held = await g.approve(40000, 0);
    const attempt = await held.part(0);
    const start = attempt.start(4);
    const adapter = p.db as unknown as PostgresAdapter;
    const transaction = adapter.drizzle.transaction.bind(adapter.drizzle);
    let committed = false;
    adapter.drizzle.transaction = (async (fn, options) => {
      if (committed && options?.accessMode === "read only") throw Error("Verification unavailable");
      const value = await transaction(fn as never, options);
      if (options?.accessMode === "read write") {
        committed = true;
        throw Error("Lost response");
      }
      return value;
    }) as typeof transaction;
    try {
      await assert.rejects(g.execute(start), { status: 503, outcome: "commit-unknown" });
    } finally {
      adapter.drizzle.transaction = transaction;
    }
    const recovery = await readRefundAttempt(p, g.proposer, start.operationKey);
    assert.equal(recovery.status, "processing");
    assert.equal(recovery.attemptKey, attempt.attemptKey);
    assert.deepEqual(await g.execute(start), recovery.receipt);
    await assert.rejects(g.execute({ ...start, attemptKey: randomUUID() }), { status: 409 });
    await g.execute(attempt.unknown(5));
    execFileSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "tests/helpers/finance-refund-restart.ts",
        String(g.base.caseID),
        attempt.attemptKey,
      ],
      { timeout: 90000 },
    );
    assert.equal((await g.prepare(0, 15000)).limit, "15000");
    const unproven = await attempt.evidence(6, { failed: true, patch: { outcome: "unknown" } });
    await assert.rejects(g.review(unproven.fail), { status: 409 });
    await g.check(40000);
    const failure = await attempt.evidence(6, { failed: true });
    await g.review(failure.fail);
    await g.check(0);
    assert.equal((await readRefundAttempt(p, g.proposer, start.operationKey)).status, "failed");
    const retry = await g.approve(40000, 0);
    assert.equal(retry.limit, "55000");
    const original = await retry.part(0);
    await g.execute(original.start(4));
    await g.execute(original.unknown(5));
    const outcome = await original.evidence(6);
    await g.execute(outcome.record);
    await g.review(outcome.verify);
    await g.check(0, 55000);
    assert.equal((await g.prepare(0, 15000)).limit, "15000");
    const revoke = await g.approve(0, 15000);
    const waiting = await revoke.part(0);
    await g.revokeStart();
    await assert.rejects(g.execute(waiting.start(4)), { status: 403 });
    await assert.rejects(readRefundAttempt(p, g.proposer, start.operationKey), { status: 404 });
    console.log(
      "PASS attempt commit unknown, restart, verified non-execution restores 550, settled 400 leaves 150, revoked access",
    );

    const excess = await f.approve(0, 10000, true);
    const extra = await excess.part(0);
    await execute(extra.start(4));
    const over = await extra.evidence(5);
    await execute(over.record);
    await review(over.verify);
    const finalState = await f.state();
    assert.equal(finalState.installments[0].R, 70000n);
    const payer = finalState.payments.find((v) => v.surplus.size)!;
    assert.equal(payer.unallocated, 0n);
    assert.equal([...payer.surplus.values()][0].R, 10000n);
    console.log("PASS attempt surplus only affects original payment");
    const d = await attemptFixture(p, db);
    const disputed = await d.approve(40000, 15000);
    const active = await disputed.part(0);
    const pending = await disputed.part(1);
    await d.execute(active.start(4));
    const roots = [(await disputed.record()).plan.basis.sources[0].rootID];
    await financeStorage(p, false, async ({ query }) => {
      for (const id of roots)
        await query(
          sql`INSERT INTO finance_adjustment_blocks(root_id,reason) VALUES(${id},'dispute')`,
        );
    });
    await assert.rejects(d.execute(pending.start(5)), { status: 409 });
    const fact = await active.evidence(5);
    await d.execute(fact.record);
    await d.review(fact.verify);
    await d.check(15000, 55000);
    const blocks = await db.query(
      "SELECT count(*)::int AS n FROM finance_adjustment_blocks WHERE root_id=ANY($1::int[]) AND reason='dispute'",
      [roots],
    );
    assert.equal(blocks.rows[0].n, 1);
    console.log(
      "PASS attempt new processing blocked by dispute while prior result can still be verified",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

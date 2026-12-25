import type { PostgresAdapter, MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";
await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-refund-reversal");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { attemptFixture } = await import("../helpers/finance-refund-attempts");
    const { recoveryFixture } = await import("../helpers/finance-refund-reversal");
    const { allocationRace } = await import("../helpers/finance-allocate-fixture");
    const f = await attemptFixture(p, db, "hundred");
    const { a, execute, review, state } = f;
    const first = async () => (await state()).installments[0];
    const check = async (expected: bigint[]) => {
      const i = await first();
      assert.deepEqual([i.amount, i.assigned, i.H, i.R, i.gap, i.topUp], expected);
    };
    const batch = await f.approve(3000, 0);
    const part = await batch.part(0);
    await execute(part.start(4));
    const fresh = await a.pay(3000);
    const topUp = async (n: number) => {
      const i = await first();
      return a.send(await a.command(fresh, a.part(0, 0, n, i.lineRevision, i.installmentRevision)));
    };
    await check([10000n, 10000n, 3000n, 0n, 3000n, 0n]);
    await assert.rejects(topUp(3000), { status: 409 });
    const done = await part.evidence(5);
    await execute(done.record);
    await review(done.verify);
    await check([10000n, 10000n, 0n, 3000n, 3000n, 3000n]);
    await assert.rejects(topUp(3001), { status: 409 });
    await topUp(3000);
    await check([10000n, 13000n, 0n, 3000n, 0n, 0n]);
    await assert.rejects(f.prepare(1, 0, false, 0, undefined, batch.approval.aftercareKey), {
      status: 409,
    });
    assert.equal((await f.prepare(1, 0)).limit, "7000");
    console.log(
      "PASS 100 held 30 not replenishable, verified permits 30, original matter and principal capped",
    );
    const migration = await import("../../src/migrations/20261225_200000_finance_refund_reversals");
    const adapter = {
      db: { execute: (statement: string) => db.query(statement) },
    } as unknown as MigrateDownArgs & MigrateUpArgs;
    await db.query("BEGIN");
    try {
      await migration.down(adapter);
      await migration.up(adapter);
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
    await check([10000n, 13000n, 0n, 3000n, 0n, 0n]);
    const r = await recoveryFixture(p, db, f, part);
    await assert.rejects(r.proof({ outcome: "pending" }), { status: 409 });
    await assert.rejects(r.proof({ merchantAccountID: 9 }), { status: 409 });
    await assert.rejects(r.proof({ amountMinor: 1 }), { status: 409 });
    const duplicateRef = (
      await db.query(
        "SELECT normalized FROM finance_payment_roots WHERE merchant_account_id=7 AND channel='fixture-bank' LIMIT 1",
      )
    ).rows[0].normalized;
    await assert.rejects(r.proof({ reference: duplicateRef.toLowerCase() }), { status: 409 });
    const { request, review: approve } = await r.proof();
    await assert.rejects(execute({ ...request, impactDigest: f.base.termsDigest }), {
      status: 409,
    });
    const driver = p.db as unknown as PostgresAdapter;
    const transaction = driver.drizzle.transaction.bind(driver.drizzle);
    let committed = false;
    driver.drizzle.transaction = (async (fn, options) => {
      if (committed && options?.accessMode === "read only") throw Error("Unavailable");
      const value = await transaction(fn as never, options);
      if (options?.accessMode === "read write") {
        committed = true;
        throw Error("Lost response");
      }
      return value;
    }) as typeof transaction;
    try {
      await assert.rejects(execute(request), { status: 503, outcome: "commit-unknown" });
    } finally {
      driver.drizzle.transaction = transaction;
    }
    const saved = await execute(request);
    assert.deepEqual(await execute(request), saved);
    await check([10000n, 13000n, 0n, 3000n, 0n, 0n]);
    await assert.rejects(review({ ...approve, reason: "Changed" }), { status: 409 });
    await assert.rejects(execute({ ...approve, expectedActorID: f.executor }), { status: 403 });
    await db.query(
      "ALTER TABLE finance_outflow_pending ADD CONSTRAINT rollback_recovery CHECK(purpose<>'supplier') NOT VALID",
    );
    try {
      await assert.rejects(review(approve), { status: 503 });
    } finally {
      await db.query("ALTER TABLE finance_outflow_pending DROP CONSTRAINT rollback_recovery");
    }
    await check([10000n, 13000n, 0n, 3000n, 0n, 0n]);
    await db.query(`CREATE FUNCTION corrupt_recovery() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN NEW.signature:=repeat('0',64); RETURN NEW; END $$;
 CREATE TRIGGER corrupt_recovery BEFORE INSERT ON finance_receipts FOR EACH ROW EXECUTE FUNCTION corrupt_recovery()`);
    try {
      await assert.rejects(review(approve), { status: 503 });
    } finally {
      await db.query(
        "DROP TRIGGER corrupt_recovery ON finance_receipts; DROP FUNCTION corrupt_recovery()",
      );
    }
    await check([10000n, 13000n, 0n, 3000n, 0n, 0n]);
    const [win, loss] = await allocationRace(p)(
      () => review(approve),
      () => review({ ...approve, operationKey: randomUUID() }),
    );
    if ("error" in win) throw win.error;
    assert.ok("value" in win);
    assert.ok("error" in loss);
    assert.equal(Reflect.get(loss.error as object, "status"), 409);
    assert.deepEqual(await review(approve), win.value);
    await check([10000n, 13000n, 0n, 0n, 0n, 0n]);
    const extraState = await state();
    assert.deepEqual(
      [
        extraState.groups[0].status,
        extraState.groups[0].excess,
        extraState.installments[0].free,
        extraState.installments[0].pendingReview,
        extraState.groups[0].unallocated,
      ],
      ["overpaid", 3000n, 10000n, 3000n, 0n],
    );
    const reversed = await f.overview(part.objectID);
    assert.equal(reversed.status, "reversed");
    assert.equal(reversed.destinations[0].heldMinor, 0);
    await assert.rejects(r.proof({}, 9), { status: 409 });
    assert.equal(
      (
        await db.query(
          `SELECT count(*)::int n FROM finance_outflow_transactions t JOIN finance_outflow_pending q USING(event_id)
 WHERE t.direction='inbound' AND t.evidence=$1`,
          [request.evidence.reference],
        )
      ).rows[0].n,
      3,
    );
    await db.query("BEGIN");
    try {
      await assert.rejects(migration.down(adapter), { code: "23514" });
    } finally {
      await db.query("ROLLBACK");
    }
    await r.revoke();
    await assert.rejects(review(approve), { status: 404 });
    console.log(
      "PASS recovery requires original route, evidence, distinct approval, unique inbound and atomic downstream effects",
    );
    const surplus = await attemptFixture(p, db);
    const refund = await surplus.approve(0, 10000, true);
    const extra = await refund.part(0);
    await surplus.execute(extra.start(4));
    const receipt = await extra.evidence(5);
    await surplus.execute(receipt.record);
    await surplus.review(receipt.verify);
    const recovery = await recoveryFixture(p, db, surplus, extra);
    const refused = await recovery.proof();
    await surplus.execute(refused.request);
    await surplus.review({ ...refused.review, decision: "reject" });
    const outstanding = await surplus.state();
    assert.equal(outstanding.payments.find((v) => v.surplus.size)?.unallocated, 0n);
    const actual = await recovery.proof({}, 9);
    await surplus.execute(actual.request);
    const restored = await surplus.review(actual.review);
    await surplus.check(0);
    assert.equal((await surplus.overview(extra.objectID)).destinations[0].heldMinor, 0);
    assert.deepEqual(await surplus.review(actual.review), restored);
    console.log(
      "PASS rejected recovery leaves surplus unchanged and a new proof only restores the original surplus",
    );
    const { readCustomerDelivery, decideDelivery } =
      await import("../../src/server/delivery/decisions");
    for (const mode of ["reduce", "dispute"] as const) {
      const x = await attemptFixture(p, db, "reduce");
      const paid = await x.approve(3000, 0);
      const b = await paid.part(0);
      await x.execute(b.start(4));
      const confirmed = await b.evidence(5);
      await x.execute(confirmed.record);
      await x.review(confirmed.verify);
      const current = async () => (await x.state()).installments[0];
      assert.equal((await current()).gap, 3000n);
      if (mode === "reduce") {
        const end = await x.cut!.prepare(true);
        await end.approve();
        await end.send();
        await end.confirm(await end.command());
        const i = await current();
        assert.deepEqual(
          [i.amount, i.retained, i.gap, i.topUp, i.pendingReview, i.blocked],
          [7000n, 7000n, 0n, 0n, 0n, true],
        );
        await assert.rejects(x.a.pay(1), { status: 409 });
        console.log(
          "PASS signed termination reduces 100 to 70 after verified 30, no inherited debt or work",
        );
      } else {
        const { principal, caseID } = x.a.f;
        for (const choice of ["dispute", "cancel"] as const) {
          const item = (await readCustomerDelivery(p, principal, caseID)).items[0];
          await decideDelivery(p, principal, {
            ...item.target,
            protocol: "delivery-decision-v1",
            operationKey: randomUUID(),
            choice,
            explicit: true,
            reason: "Check remaining service",
            ...(choice === "cancel"
              ? { acceptCompleted: item.done, cancelRemaining: item.remaining }
              : {}),
          });
          assert.equal((await current()).blocked, true);
          await assert.rejects(x.a.pay(1), { status: 409 });
        }
        console.log("PASS disputed and cancelled work cannot collect a top-up");
      }
    }
    const { restore } = await import("../helpers/finance-storage-fixture");
    await restore(db);
    console.log("PASS PG15 recovery and original histories restored with identical fingerprints");
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

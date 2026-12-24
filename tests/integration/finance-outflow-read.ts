import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";

await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-outflow-read");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { allocationFixture } = await import("../helpers/finance-allocate-fixture");
    const { refundHistory } = await import("../helpers/finance-outflow-read");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { readBalances, readCoverage } = await import("../../src/server/finance/balances");
    const { readOutflowParts } = await import("../../src/server/finance/outflow-history");
    const { line } = await import("../../src/server/finance/read");
    const a = await allocationFixture(p, db);
    const { caseID } = a.f;
    const payment = await a.pay(100);
    const original = await a.command(payment, a.part(0, 0, 100));
    await a.send(original);
    const state = () =>
      financeStorage(p, true, async (ctx) => {
        const s = await readBalances(ctx, caseID, a.termsID);
        assert.equal(s.status, "known");
        return s;
      });
    const cover = () =>
      financeStorage(p, true, async (ctx) => (await readCoverage(ctx, caseID, a.termsID))[0]);
    const history = await refundHistory(p, a, original);
    assert.equal((await cover()).gap, 0n);
    await history.approve();
    const held = await state();
    const part = held.installments[0];
    assert.deepEqual(
      [part.assigned, part.gap, part.topUp, part.free, held.payments[0].unallocated],
      [100n, 30n, 0n, 70n, 0n],
    );
    const detail = await financeStorage(p, true, (ctx) => readOutflowParts(ctx, caseID));
    assert.deepEqual(detail.get(original.entries[0].sourceDetailID), {
      A: 100n,
      R: 0n,
      H: 30n,
      S: 0n,
      J: 0n,
    });
    assert.equal(line(part, held).reason, "review");
    assert.equal(line(part, held).coveredMinor, "70");
    const extra = await a.pay(30);
    const topUp = async () => {
      const i = await cover();
      return a.command(extra, a.part(0, 0, 30, i.lineRevision, i.installmentRevision));
    };
    await assert.rejects(a.send(await topUp()), { status: 409 });
    await history.begin();
    await history.unknown();
    assert.equal((await cover()).topUp, 0n);
    await history.record();
    assert.equal((await cover()).gap, 30n);
    await history.verify();
    const verified = await state();
    const after = verified.installments[0];
    assert.deepEqual(
      [after.assigned, after.gap, after.topUp, verified.payments[0].unallocated],
      [100n, 30n, 30n, 0n],
    );
    assert.equal(line(after, verified).reason, "unpaid");
    await a.send(await topUp());
    const paid = await state();
    const i = paid.installments[0];
    assert.deepEqual(
      [i.assigned, i.gap, i.topUp, i.free, paid.groups[0].assigned],
      [130n, 0n, 0n, 100n, 100n],
    );
    console.log(
      "PASS signed hold, unknown, verification and later top-up preserve gross allocations and U",
    );
    const collection = await a.command(await a.pay(100), a.part(2, 0, 100));
    await a.send(collection);
    const remit = await refundHistory(p, a, collection, 80);
    const collected = async () =>
      (await state()).installments.find(
        (x) => x.installmentID === collection.entries[0].installmentID,
      )!;
    const before = (await collected()).gap;
    await remit.remit();
    await remit.begin();
    await remit.unknown();
    const outstanding = await collected();
    assert.deepEqual(
      [outstanding.gap, outstanding.J, outstanding.S, outstanding.free],
      [before, 80n, 0n, 20n],
    );
    await remit.record();
    await remit.verify();
    const settled = await collected();
    assert.deepEqual([settled.gap, settled.J, settled.S, settled.free], [before, 0n, 80n, 20n]);
    console.log("PASS remittance consumes shared headroom but never reduces customer coverage");
    const { amendmentFixture } = await import("../helpers/finance-amendment-fixture");
    const x = await amendmentFixture(p, db, 420);
    const reduced = await refundHistory(p, x.a, x.original, 30000);
    await reduced.approve();
    const removal = await x.prepare(true);
    await removal.approve();
    await removal.send();
    await assert.rejects(removal.confirm(await removal.command()), { status: 409 });
    await reduced.begin();
    await reduced.record();
    await reduced.verify();
    assert.equal((await x.balances()).installments[0].topUp, 30000n);
    await removal.confirm(await removal.command());
    const retired = (await x.balances()).installments[0];
    assert.deepEqual(
      [retired.amount, retired.gap, retired.topUp, retired.pendingReview, retired.retained],
      [70000n, 0n, 0n, 0n, 70000n],
    );
    console.log("PASS signed amendment reduces 1000 to 700 after verified 300 refund");
    const { gateFixture } = await import("../helpers/finance-gate-fixture");
    const g = await gateFixture(p, db);
    const allocation = await g.a.command(await g.a.pay(30000), g.a.part(0, 0, 30000));
    await g.a.send(allocation);
    assert.equal((await g.read()).payment, "verified");
    const guarded = await refundHistory(p, g.a, allocation);
    await guarded.approve();
    const { fundsGate } = await import("../../src/server/finance/gate");
    const { dbTime } = await import("../../src/server/delivery/capacity");
    for (const phase of ["schedule", "start", "work"] as const) {
      const result = await financeStorage(p, true, async (ctx) =>
        fundsGate(ctx, g.base, phase, await dbTime(ctx)),
      );
      assert.equal(result.payment, "pending");
    }
    await guarded.cancel();
    assert.equal((await g.read()).payment, "verified");
    console.log("PASS actual payment gates and unexecuted cancellation");
    const bad = await allocationFixture(p, db);
    const badEntry = await bad.command(await bad.pay(100), bad.part(0, 0, 100));
    await bad.send(badEntry);
    const corrupted = await refundHistory(p, bad, badEntry);
    await corrupted.approve();
    const checkBad = () =>
      financeStorage(p, true, (ctx) => readCoverage(ctx, bad.f.caseID, bad.termsID));
    assert.equal((await checkBad())[0].gap, 30n);
    await corrupted.cancel(true);
    await assert.rejects(checkBad(), { status: 503 });
    assert.equal((await cover()).gap, 0n);
    console.log("PASS corrupted receipt blocks coverage");
    const missing = await allocationFixture(p, db);
    const m = await missing.command(await missing.pay(100), missing.part(0, 0, 100));
    await missing.send(m);
    const lost = await refundHistory(p, missing, m);
    await lost.approve();
    await lost.begin();
    await lost.unknown();
    await lost.failWithoutEvidence();
    await assert.rejects(
      financeStorage(p, true, (ctx) => readCoverage(ctx, missing.f.caseID, missing.termsID)),
      { status: 503 },
    );
    console.log("PASS missing channel evidence cannot release unknown holds");
    const failures: string[] = [];
    async function boundary(name: string, run: () => Promise<void>) {
      try {
        await run();
      } catch (error) {
        failures.push(name + ": " + (error instanceof Error ? error.message : "error"));
      }
    }
    await boundary("cumulative", async () => {
      const { refreshCoverage } = await import("../../src/server/finance/outflow-balance");
      const large = { ...i, amount: 1000000000n, assigned: 1000000001n, R: 1n };
      refreshCoverage(large);
      assert.deepEqual([large.free, large.gap, large.topUp], [1000000000n, 0n, 0n]);
    });
    await boundary("return", async () => {
      await remit.returnRemittance(false);
      const returned = await collected();
      assert.deepEqual([returned.gap, returned.S, returned.free], [before, 60n, 40n]);
      await remit.returnRemittance(true);
      await assert.rejects(collected(), { status: 503 });
    });
    await boundary("move", async () => {
      const z = await amendmentFixture(p, db);
      const proposal = await z.prepare();
      await proposal.approve();
      await proposal.send();
      await proposal.confirm(await proposal.command());
      const reserved = await refundHistory(p, z.a, z.original, 10000);
      await reserved.approve();
      await reserved.begin();
      await reserved.unknown();
      const s = await z.balances();
      const target = s.installments.at(-1)!;
      const { parseCustomerFunds } = await import("../../src/lib/finance/protocol");
      const { move } = await import("../../src/server/finance/transfer-balance");
      const payer = z.a.f.body.expectedCustomerID;
      const cmd = parseCustomerFunds({
        protocol: "finance-v1",
        action: "authorize-transfer",
        expectedCustomerID: payer,
        payerCustomerID: payer,
        caseID: z.a.f.caseID,
        expectedCaseRevision: s.source.caseRevision,
        termsVersion: s.source.version,
        termsDigest: s.source.digest,
        effectiveFingerprint: s.source.plan.effectiveFingerprint,
        operationKey: randomUUID(),
        expiresAt: z.a.f.x.f.at(1),
        objectID: null,
        expectedRevision: 0,
        agree: true,
        entries: [
          {
            paymentKey: reserved.paymentKey,
            allocationKey: z.original.entries[0].sourceDetailID,
            allocationRevision: 3,
            balanceRevision: s.payments[0].revision,
            amountMinor: 60000,
            sourceVersion: target.sourceVersion,
            lineId: target.lineId,
            lineRevision: target.lineRevision,
            installmentID: target.installmentID,
            installmentRevision: target.installmentRevision,
            purpose: target.purpose,
            payee: target.payee,
            beneficiary: target.beneficiary,
            currency: target.currency,
          },
        ],
      });
      assert.equal(cmd.action, "authorize-transfer");
      await assert.rejects(
        financeStorage(p, true, (ctx) => move(ctx, s, cmd)),
        { status: 409 },
      );
    });
    await boundary("ownership", async () => {
      const previous = await allocationFixture(p, db);
      const next = await allocationFixture(p, db, false, previous.f.x.f.team);
      const { correctionFixture } = await import("../helpers/finance-corrections-fixture");
      const cross = correctionFixture(p, db, previous, next);
      for (const t of [previous, next]) {
        await cross.grant(cross.applicant, t, "request-correction");
        await cross.grant(cross.reviewer, t, "review-correction");
      }
      const cmd = await previous.command(await previous.pay(100), previous.part(0, 0, 100));
      await previous.send(cmd);
      const hold = await refundHistory(p, previous, cmd);
      await hold.approve();
      await hold.cancel();
      const request = await cross.request(previous, { objectID: cmd.objectID, revision: 5 }, next);
      await cross.send(request);
      const result = await cross.review(request);
      const projected = await financeStorage(p, true, (ctx) => readBalances(ctx, next.f.caseID));
      assert.equal(projected.payments[0].revision, result.revision);
      assert.equal(projected.payments[0].unallocated, 100n);
      assert.equal(projected.installments[0].assigned, 0n);
    });
    assert.deepEqual(failures, []);
    console.log(
      "PASS cumulative gross, return reference, unknown transfer block, reassigned payment versions",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

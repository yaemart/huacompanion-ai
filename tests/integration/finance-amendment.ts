import assert from "node:assert/strict";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";
await financePreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { amendmentFixture } = await import("../helpers/finance-amendment-fixture");
    const x = await amendmentFixture(p, db);
    const { upgrade, downgradeAmendments, restore } =
      await import("../helpers/finance-storage-fixture");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { sql } = await import("@payloadcms/db-postgres");
    await upgrade(db, "amendment");
    const counts = async () =>
      (
        await db.query(`SELECT
      (SELECT count(*) FROM finance_amendments) amendments,
      (SELECT count(*) FROM delivery_amendment_actions) actions,
      (SELECT count(*) FROM delivery_items) items,
      (SELECT count(*) FROM finance_payments) payments,
      (SELECT count(*) FROM finance_allocations) allocations,
      (SELECT count(*) FROM finance_events) events`)
      ).rows[0];
    const { paymentPlan, ...missing } = x.input();
    await assert.rejects(x.draft(missing), { status: 409 });
    const invalid = x.input();
    Object.assign(invalid.paymentPlan.lines[0].installments[0], {
      installmentID: x.a.plan.lines[0].installments[0].installmentID,
    });
    await assert.rejects(x.draft(invalid), { status: 409 });
    assert.equal(paymentPlan.lines[0].amountMinor, 84000);
    for (const resolution of ["decline", "withdraw"]) {
      const proposal = await x.prepare();
      await proposal.approve();
      await proposal.send();
      const paused = await x.balances();
      assert.equal(paused.installments[0].blocked, true);
      assert.deepEqual(
        [paused.installments[0].free, paused.installments[0].transferable],
        [0n, 0n],
      );
      assert.equal(paused.installments[0].assigned, 100000n);
      if (resolution === "decline") await proposal.confirm(await proposal.command("decline"));
      else await proposal.withdraw();
      const unchanged = await x.balances();
      assert.deepEqual(
        [
          unchanged.source.version,
          unchanged.installments[0].blocked,
          unchanged.installments[0].assigned,
        ],
        [1, false, 100000n],
      );
    }
    console.log(
      "PASS FIN06 missing terms, duplicate installment, decline and withdrawal preserve original coverage",
    );
    const { correctionFixture } = await import("../helpers/finance-corrections-fixture");
    const { allocationFixture } = await import("../helpers/finance-allocate-fixture");
    const origin = await allocationFixture(p, db, false, x.a.f.x.f.team);
    const move = correctionFixture(p, db, origin, x.a);
    for (const target of [origin, x.a]) {
      await move.grant(move.applicant, target, "request-correction");
      await move.grant(move.reviewer, target, "review-correction");
    }
    const incoming = await origin.pay(120);
    const request = await move.request(origin, incoming, x.a);
    await move.send(request);
    const offer = await x.prepare();
    await assert.rejects(offer.send(), { status: 409 });
    await assert.rejects(x.a.send({ ...offer.approval, jointDigest: "0".repeat(64) }), {
      status: 409,
    });
    const { financeCommand } = await import("../../src/server/finance/commands");
    const alias = await x.a.f.make(
      (
        await db.query("SELECT person_id FROM finance_staff_bindings WHERE staff_id=$1", [
          x.a.f.x.manager.id,
        ])
      ).rows[0].person_id,
    );
    await assert.rejects(
      financeCommand(p, alias.user, { ...offer.approval, expectedActorID: alias.user.id }),
      { status: 403 },
    );
    const approved = await offer.approve();
    assert.deepEqual(await offer.approve(), approved);
    await offer.send();
    const publicOffer = await offer.read();
    assert.deepEqual(
      publicOffer.paymentPlan?.map((l) => [l.amountMinor, l.purpose, l.refundTermsVersion]),
      [
        [30000, "service", 1],
        [84000, "service", 1],
      ],
    );
    assert.doesNotMatch(
      JSON.stringify(publicOffer),
      /priorPayees|personID|rootID|termsID|sources|evidence|approvalEvent|signature/,
    );
    const cmd = await offer.command();
    const before = await counts();
    for (const patch of [
      { previousFingerprint: "0".repeat(64) },
      { envelopeDigest: "0".repeat(64) },
      { agree: false },
    ]) {
      await assert.rejects(offer.confirm({ ...cmd, ...patch }));
      assert.deepEqual(await counts(), before);
    }
    await db.query(
      "ALTER TABLE finance_amendments ADD CONSTRAINT fail_binding CHECK(false) NOT VALID",
    );
    try {
      await assert.rejects(offer.confirm(cmd));
      assert.deepEqual(await counts(), before);
      assert.equal((await offer.read()).status, "sent");
    } finally {
      await db.query("ALTER TABLE finance_amendments DROP CONSTRAINT fail_binding");
    }
    const success = await offer.confirm(cmd);
    assert.deepEqual(await offer.confirm(cmd), success);
    assert.deepEqual(await offer.approve(), approved);
    assert.deepEqual(await counts(), {
      ...before,
      amendments: "1",
      actions: String(Number(before.actions) + 1),
      items: String(Number(before.items) + 1),
    });
    const state = await x.balances();
    const [old, next] = state.installments;
    assert.deepEqual(
      [old.amount, old.frozen, next.amount, next.assigned],
      [30000n, 70000n, 84000n, 0n],
    );
    assert.equal(BigInt(state.source.plan.totalMinor), 114000n);
    assert.deepEqual(
      [
        old.retained,
        old.transferable,
        old.topUp,
        next.gap,
        state.groups[0].assigned,
        state.groups[0].verified,
        state.groups[0].gap,
      ],
      [30000n, 0n, 0n, 84000n, 30000n, 100000n, 84000n],
    );
    assert.equal(state.source.plan.effectiveFingerprint, offer.key.fingerprint);
    assert.equal((await x.a.send(x.original)).revision, 3);
    await assert.rejects(x.draft(x.input()), { status: 409 });
    await db.query("BEGIN");
    try {
      await assert.rejects(downgradeAmendments(db), /Preserve finance amendments/);
    } finally {
      await db.query("ROLLBACK");
    }
    await restore(db);
    const newPay = await x.a.pay(100);
    const replacement = {
      ...x.a.part(0, 0, 100),
      sourceVersion: next.sourceVersion,
      lineId: next.lineId,
      installmentID: next.installmentID,
    };
    const fresh = await x.a.command(newPay, replacement);
    await assert.rejects(x.a.send(fresh), { status: 409 });
    await x.a.send({
      ...fresh,
      termsVersion: state.source.version,
      termsDigest: state.source.digest,
      effectiveFingerprint: state.source.plan.effectiveFingerprint,
    });
    assert.deepEqual(
      (await x.balances()).installments.map((i) => i.assigned),
      [100000n, 100n],
    );
    console.log(
      "PASS FIN06 300 retained, 700 held, new 840 due and zero inherited, atomic rollback, replay, upgrade and PG15 restore",
    );
    const partial = await amendmentFixture(p, db, 180, false, 10000);
    const removal = await partial.prepare(true);
    await removal.approve();
    await removal.send();
    await removal.confirm(await removal.command());
    const remaining = await partial.balances();
    const retained = remaining.installments[0];
    const reviewed = await Promise.allSettled([move.review(request)]);
    assert.deepEqual(
      [retained.amount, retained.gap, retained.topUp, reviewed[0].status],
      [30000n, 20000n, 20000n, "rejected"],
    );
    assert.ok(reviewed[0].status === "rejected" && reviewed[0].reason.status === 409);
    await move.review(request, "reject");
    const freshRequest = await move.request(
      origin,
      { ...incoming, revision: incoming.revision + 2 },
      x.a,
    );
    await move.send(freshRequest);
    await move.review(freshRequest);
    assert.equal(
      (await x.balances()).payments.find((i) => i.id === incoming.objectID)?.unallocated,
      120n,
    );
    const topUp = await partial.a.pay(20001);
    const supplement = async (n: number) => ({
      ...(await partial.a.command(
        topUp,
        partial.a.part(0, 0, n, retained.lineRevision, retained.installmentRevision),
      )),
      termsDigest: remaining.source.digest,
      termsVersion: remaining.source.version,
      effectiveFingerprint: remaining.source.plan.effectiveFingerprint,
    });
    await assert.rejects(partial.a.send(await supplement(20001)), { status: 409 });
    const exact = await supplement(20000);
    const filled = await partial.a.send(exact);
    assert.deepEqual(await partial.a.send(exact), filled);
    const settled = await partial.balances();
    const completed = settled.installments[0];
    assert.deepEqual(
      [
        completed.assigned,
        completed.retained,
        completed.pendingReview,
        completed.gap,
        completed.topUp,
        completed.transferable,
        settled.groups[0].unallocated,
      ],
      [30000n, 30000n, 0n, 0n, 0n, 0n, 1n],
    );
    await assert.rejects(partial.a.pay(1), { status: 409 });
    console.log(
      "PASS FIN06 retained shortfall can be paid exactly, superseded target approval rejected until reviewed anew",
    );
    const odd = await amendmentFixture(p, db, 37);
    for (const hours of [9, 10]) {
      const rounded = odd.input();
      rounded.quote.lines[0].quantity = hours;
      rounded.paymentPlan.lines[0].amountMinor = hours * 12000;
      rounded.paymentPlan.lines[0].installments[0].amountMinor = hours * 12000;
      await assert.rejects(odd.draft(rounded), { status: 409 });
    }
    console.log("PASS FIN06 no rounding 563 remaining minutes to nine or ten hours");
    const { observeLifecycleRace } = await import("../helpers/quote-lifecycle-race-fixture");
    for (const first of [true, false]) {
      const y = await amendmentFixture(p, db, 180, true);
      const item = await y.prepare();
      await item.approve();
      const pay = await y.a.pay(100);
      const allocate = await y.a.command(pay, y.a.part(1, 0, 100));
      await item.send();
      const current = await y.balances();
      assert.deepEqual(
        current.installments.map((i) => i.blocked),
        [true, false],
      );
      const accept = await item.command();
      const allocateSibling = () => y.a.send(allocate);
      const confirm = () => item.confirm(accept);
      const find = p.findByID.bind(p);
      let held = false;
      const [a, b] = await observeLifecycleRace(
        p,
        726271,
        (stop) => {
          p.findByID = (async (opts: Parameters<typeof find>[0]) => {
            const value = await find(opts);
            if (!held && opts.collection === "service-cases") {
              held = true;
              await stop(opts.req!);
            }
            return value;
          }) as typeof find;
          return () => {
            p.findByID = find;
          };
        },
        first ? allocateSibling : confirm,
        first ? confirm : allocateSibling,
      );
      if ("error" in a) throw a.error;
      if (first && "error" in b) throw b.error;
      const after = await y.balances();
      if (!first) {
        assert.ok("error" in b);
        assert.equal(Reflect.get(b.error as Error, "status"), 409);
        await y.a.send({
          ...allocate,
          termsDigest: after.source.digest,
          termsVersion: after.source.version,
          effectiveFingerprint: after.source.plan.effectiveFingerprint,
        });
      }
      const result = await y.balances();
      assert.deepEqual(result.source.plan.lines[1], y.a.plan.lines[1]);
      assert.deepEqual(
        result.installments.map((i) => i.assigned),
        [100000n, 100n, 0n],
      );
      assert.equal(result.installments[1].blocked, false);
    }
    console.log(
      "PASS FIN08 two actual PG wait orders preserve sibling installments and reject stale allocation",
    );
    for (const reason of ["refund", "unknown"]) {
      const y = await amendmentFixture(p, db);
      const item = await y.prepare();
      await item.approve();
      await item.send();
      const consent = await item.command();
      const root = (await y.balances()).payments[0].rootID;
      await financeStorage(p, false, async ({ query }) => {
        await query(
          sql`INSERT INTO finance_adjustment_blocks(root_id,reason) VALUES(${root},${reason})`,
        );
      });
      const snapshot = await counts();
      await assert.rejects(item.confirm(consent), { status: 409 });
      assert.deepEqual(await counts(), snapshot);
      assert.equal((await item.read()).status, "sent");
      await item.withdraw();
    }
    console.log(
      "PASS FIN06 reserved refund and unknown outcome block confirmation without partial writes",
    );
    await db.query("ALTER TABLE finance_amendments DISABLE TRIGGER finance_append");
    try {
      await db.query("UPDATE finance_amendments SET signature=repeat('0',64) WHERE case_id=$1", [
        x.a.f.caseID,
      ]);
    } finally {
      await db.query("ALTER TABLE finance_amendments ENABLE TRIGGER finance_append");
    }
    await assert.rejects(x.balances(), { status: 503 });
    await assert.rejects(offer.confirm(cmd), { status: 503 });
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

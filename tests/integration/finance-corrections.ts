import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";
await financePreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { allocationFixture } = await import("../helpers/finance-allocate-fixture");
    const a = await allocationFixture(p, db);
    const b = await allocationFixture(p, db, false, a.f.x.f.team);
    const payment = await a.pay(100);
    const allocated = await a.send(await a.command(payment, a.part(0, 0, 40)));
    const { f } = a;
    const originalEventID = (
      await db.query("SELECT event_id FROM finance_payment_reviews WHERE payment_id=$1", [
        payment.objectID,
      ])
    ).rows[0].event_id;
    const cmd = {
      protocol: "finance-v1",
      action: "request-correction",
      caseID: f.caseID,
      expectedCaseRevision: await f.revision(),
      expectedActorID: f.independent.id,
      operationKey: randomUUID(),
      objectID: allocated.objectID,
      expectedRevision: allocated.revision,
      originalEventID,
      reason: "Fictional owner mismatch",
      impactDigest: "a".repeat(64),
      evidence: { source: "bank", reference: randomUUID(), contentDigest: "b".repeat(64) },
      change: {
        kind: "reassign",
        targetCaseID: b.f.caseID,
        expectedTargetCaseRevision: await b.f.revision(),
      },
    };
    await f.denied(() => a.send(cmd), 404);
    const { correctionFixture } = await import("../helpers/finance-corrections-fixture");
    const { upgrade, restore, downgradeAdjustments } =
      await import("../helpers/finance-storage-fixture");
    const { readFinanceReceipt } = await import("../../src/server/finance/commands");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { sql } = await import("@payloadcms/db-postgres");
    const { send, balances, grant, request, decision, review, applicant, reviewer } =
      correctionFixture(p, db, a, b);
    const counts = async () =>
      (
        await db.query(`SELECT
 (SELECT count(*) FROM finance_events) events,(SELECT count(*) FROM finance_receipts) receipts,
 (SELECT count(*) FROM finance_adjustments) adjustments,(SELECT count(*) FROM finance_adjustment_audits) audits`)
      ).rows[0];
    const owners = async (id: number) =>
      (
        await db.query("SELECT case_id FROM finance_current_owners WHERE payment_id=$1", [id])
      ).rows.map((r) => r.case_id);
    await upgrade(db, "corrections");
    assert.equal((await balances(a)).installments[0].gap, 60n);
    await grant(applicant, a, "request-correction");
    for (const targetCaseID of [f.x.f.foreignCase.c.id, 2147483647, b.f.caseID]) {
      await f.denied(() => send({ ...cmd, change: { ...cmd.change, targetCaseID } }), 404);
    }
    const revokeApplicant = await grant(applicant, b, "request-correction");
    await grant(reviewer, a, "review-correction");
    await grant(applicant, a, "review-correction");
    await grant(applicant, b, "review-correction");
    for (const wrong of [
      { merchantAccountID: 9 },
      { payerRef: randomUUID() },
      { currency: "USD" },
      { payee: { kind: "provider", id: 3 } },
      { amountMinor: 99 },
    ]) {
      const bad = await request(a, allocated, b, wrong);
      await f.denied(() => send(bad));
    }
    const initial = await request(a, allocated, b);
    await f.denied(() => send({ ...initial, impactDigest: "0".repeat(64) }));
    const { previewFundsUpgrade } = await import("../../src/server/finance/upgrade-preview");
    const preview = async () =>
      (await previewFundsUpgrade(p, f.boss, 100)).rows.filter((r) =>
        [f.caseID, b.f.caseID].includes(r.caseID),
      );
    const beforeCorrection = await preview();
    const freeze = await send(initial);
    const afterCorrection = await preview();
    assert.equal(afterCorrection.length, 2);
    for (const [i, r] of beforeCorrection.entries())
      assert.notEqual(afterCorrection[i].sourceDigest, r.sourceDigest);
    assert.equal(freeze.revision, 4);
    assert.deepEqual(await send(initial), freeze);
    await f.denied(() => send({ ...initial, reason: "different reason" }));
    await f.denied(() => send({ ...initial, operationKey: randomUUID() }));
    const frozen = await balances(a);
    assert.deepEqual(
      [frozen.groups[0].service, frozen.groups[0].assigned, frozen.groups[0].frozen],
      [0n, 0n, 40n],
    );
    assert.equal(frozen.installments[0].gap, 100n);
    assert.equal(frozen.installments[0].topUp, 60n);
    await f.denied(async () => a.send(await a.command(freeze, a.part(0, 0, 10, 2, 2))));
    await f.denied(() => review(initial), 404);
    let revokeReviewer = await grant(reviewer, b, "review-correction");
    await f.denied(() => send(decision(initial, "approve", applicant)), 403);
    const person = (
      await db.query("SELECT person_id FROM finance_staff_bindings WHERE staff_id=$1", [
        applicant.id,
      ])
    ).rows[0].person_id;
    const { user: alias } = await f.make(person);
    await grant(alias, a, "review-correction");
    await grant(alias, b, "review-correction");
    await f.denied(() => send(decision(initial, "approve", alias), alias), 403);
    await revokeApplicant();
    await f.denied(() => review(initial), 403);
    await f.denied(() => send(initial), 404);
    const replaceApplicant = await grant(applicant, b, "request-correction");
    await f.denied(() => review(initial));
    const rejected = await review(initial, "reject");
    assert.equal(rejected.resultCode, "rejected");
    assert.equal((await balances(a)).installments[0].gap, 60n);
    console.log(
      "PASS FIN08 freeze, both scopes, independent people, revoked then replaced grant invalidates approval",
    );
    const move = await request(a, rejected, b);
    await send(move);
    await revokeReviewer();
    await f.denied(() => review(move), 404);
    revokeReviewer = await grant(reviewer, b, "review-correction");
    const yes = decision(move);
    const before = await counts();
    for (const [table, condition] of [
      ["finance_adjustment_audits", "effect<>'received'"],
      ["finance_receipts", "action<>'review-correction'"],
    ]) {
      await db.query(
        "ALTER TABLE " +
          table +
          " ADD CONSTRAINT injected_failure CHECK(" +
          condition +
          ") NOT VALID",
      );
      try {
        await f.denied(() => send(yes, reviewer), 503);
      } finally {
        await db.query("ALTER TABLE " + table + " DROP CONSTRAINT injected_failure");
      }
      assert.deepEqual(await counts(), before);
      assert.deepEqual(await owners(payment.objectID), [f.caseID]);
    }
    const approved = await send(yes, reviewer);
    assert.equal(approved.revision, 7);
    assert.deepEqual(await send(yes, reviewer), approved);
    assert.deepEqual(
      await readFinanceReceipt(p, { kind: "staff", user: reviewer }, yes.operationKey),
      approved,
    );
    await f.denied(() => review(move));
    assert.deepEqual(await owners(payment.objectID), [b.f.caseID]);
    assert.equal((await db.query("SELECT id FROM finance_payment_roots")).rowCount, 1);
    const left = await balances(a);
    const right = await balances(b);
    assert.equal(left.installments[0].assigned, 0n);
    assert.equal(left.groups[0].verified, 0n);
    assert.deepEqual([right.payments[0].assigned, right.payments[0].unallocated], [0n, 100n]);
    assert.equal(right.installments[0].gap, 100n);
    const audit = (
      await db.query(
        `SELECT a.case_id,a.effect FROM finance_adjustment_audits a JOIN finance_events e ON e.id=a.event_id
 WHERE e.operation_key=$1 ORDER BY a.case_id`,
        [yes.operationKey],
      )
    ).rows;
    assert.deepEqual(audit, [
      { case_id: f.caseID, effect: "released" },
      { case_id: b.f.caseID, effect: "received" },
    ]);
    assert.deepEqual(Object.keys(approved).sort(), [
      "action",
      "objectID",
      "operationKey",
      "resultCode",
      "revision",
    ]);
    await f.denied(async () => send(await a.command(approved, a.part(0, 0, 5, 3, 3))), 404);
    const reassigned = await b.send(await b.command(approved, b.part(0, 0, 40)));
    assert.equal((await balances(b)).installments[0].gap, 60n);
    assert.equal((await balances(a)).installments[0].gap, 100n);
    const raw = (
      await db.query("SELECT command FROM finance_payments WHERE id=$1", [payment.objectID])
    ).rows[0].command;
    await f.denied(() => send({ ...raw, operationKey: randomUUID() }, f.actor));
    console.log(
      "PASS FIN02 one transaction root, one current owner, rollback, old coverage removed and new allocation explicit",
    );
    const amend = await request(b, reassigned, "amend");
    await send(amend);
    const amended = await review(amend);
    const amendedEvent = (
      await db.query("SELECT id FROM finance_events WHERE operation_key=$1", [amended.operationKey])
    ).rows[0].id;
    assert.equal((await balances(b)).payments[0].evidenceEventID, amendedEvent);
    assert.equal((await balances(b)).payments[0].principal, 100n);
    assert.equal((await balances(b)).payments[0].assigned, 40n);
    const reverse = await request(b, amended, 30);
    await send(reverse);
    const reduced = await review(reverse);
    const reducedState = (await balances(b)).payments[0];
    assert.deepEqual(
      [reducedState.principal, reducedState.assigned, reducedState.unallocated],
      [70n, 40n, 30n],
    );
    await f.denied(() => request(b, reduced, 71));
    const rest = await request(b, reduced, 70);
    await send(rest);
    await review(rest);
    assert.equal((await balances(b)).groups[0].verified, 0n);
    assert.equal((await balances(b)).installments[0].gap, 100n);
    await f.denied(() => send({ ...raw, operationKey: randomUUID() }, f.actor));
    console.log(
      "PASS FIN02 evidence amendment, partial and full reversal, cumulative limit, original reference still reserved",
    );
    const { observeLifecycleRace } = await import("../helpers/quote-lifecycle-race-fixture");
    const race = (first: () => Promise<unknown>, second: () => Promise<unknown>) => {
      const find = p.findByID.bind(p);
      let held = false;
      return observeLifecycleRace(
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
        first,
        second,
      );
    };
    const leftPayment = await a.pay(120);
    const rightPayment = await b.pay(140);
    const outbound = await request(a, leftPayment, b);
    const inbound = await request(b, rightPayment, a);
    const ok = ([x, y]: Awaited<ReturnType<typeof race>>) => {
      if ("error" in x) throw x.error;
      if ("error" in y) throw y.error;
    };
    ok(
      await race(
        () => send(outbound),
        () => send(inbound),
      ),
    );
    ok(
      await race(
        () => review(inbound),
        () => review(outbound),
      ),
    );
    assert.deepEqual(await owners(leftPayment.objectID), [b.f.caseID]);
    assert.deepEqual(await owners(rightPayment.objectID), [a.f.caseID]);
    const backA = await request(b, { ...leftPayment, revision: 4 }, a);
    const backB = await request(a, { ...rightPayment, revision: 4 }, b);
    ok(
      await race(
        () => send(backA),
        () => send(backB),
      ),
    );
    ok(
      await race(
        () => review(backB),
        () => review(backA),
      ),
    );
    assert.deepEqual(await owners(leftPayment.objectID), [a.f.caseID]);
    assert.deepEqual(await owners(rightPayment.objectID), [b.f.caseID]);
    assert.equal((await balances(a)).groups[0].verified, 120n);
    assert.equal((await balances(b)).groups[0].verified, 140n);
    console.log(
      "PASS FIN08 two PG sessions moving in opposite directions in both orders, ownership chain returns to origin",
    );
    // The request grant can change during the lock wait without an intervening grant write.
    await replaceApplicant();
    const cutoff = new Date(Date.now() + 7000).toISOString();
    await grant(applicant, b, "request-correction", { startsAt: f.x.f.at(-1), expiresAt: cutoff });
    await grant(applicant, b, "request-correction", { startsAt: cutoff, expiresAt: f.x.f.at(2) });
    const stale = await request(a, { ...leftPayment, revision: 6 }, b);
    await send(stale);
    const find = p.findByID.bind(p);
    let crossed = false;
    p.findByID = (async (opts: Parameters<typeof find>[0]) => {
      const result = await find(opts);
      if (!crossed && opts.collection === "service-cases") {
        crossed = true;
        await db.query(
          "SELECT pg_sleep(greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp()))+0.05)",
          [cutoff],
        );
      }
      return result;
    }) as typeof find;
    try {
      await f.denied(() => review(stale));
      assert.equal(crossed, true);
    } finally {
      p.findByID = find;
    }
    const cleared = await review(stale, "reject");
    console.log(
      "PASS FIN08 authorization changes during approval cannot validate an earlier request",
    );
    const pending = await request(a, cleared, b);
    await send(pending);
    const rootID = (
      await db.query("SELECT id FROM finance_payment_roots WHERE payment_id=$1", [
        leftPayment.objectID,
      ])
    ).rows[0].id;
    await financeStorage(p, false, async ({ query }) => {
      await query(
        sql`INSERT INTO finance_adjustment_blocks(root_id,reason) VALUES(${rootID},'consumed')`,
      );
    });
    await f.denied(() => review(pending));
    assert.deepEqual(await owners(leftPayment.objectID), [f.caseID]);
    assert.ok((await balances(a)).payments.find((r) => r.id === leftPayment.objectID)?.pending);
    await db.query("BEGIN");
    try {
      await assert.rejects(downgradeAdjustments(db), /Preserve finance adjustments/);
    } finally {
      await db.query("ROLLBACK");
    }
    await restore(db);
    await revokeReviewer();
    await f.denied(
      () => readFinanceReceipt(p, { kind: "staff", user: reviewer }, yes.operationKey),
      404,
    );
    await db.query("ALTER TABLE finance_adjustment_audits DISABLE TRIGGER finance_append");
    try {
      await db.query(
        "DELETE FROM finance_adjustment_audits WHERE event_id=(SELECT id FROM finance_events WHERE operation_key=$1) AND case_id=$2",
        [yes.operationKey, b.f.caseID],
      );
    } finally {
      await db.query("ALTER TABLE finance_adjustment_audits ENABLE TRIGGER finance_append");
    }
    await assert.rejects(balances(a), { status: 503 });
    await assert.rejects(balances(b), { status: 503 });
    console.log(
      "PASS FIN02 downstream consumption keeps frozen owner, upgrade and restore, tampered audit rejected on both sides",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

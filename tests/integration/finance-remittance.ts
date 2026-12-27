import type { PostgresAdapter } from "@payloadcms/db-postgres";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";
await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-remittance");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });

  try {
    const { readOperatingFacts } = await import("../../src/server/finance/operating-facts");
    const { holdFixture } = await import("../helpers/finance-refund-holds");
    const { allocationRace } = await import("../helpers/finance-allocate-fixture");
    const { available } = await import("../../src/server/finance/transfer-balance");
    for (const remitFirst of [true, false]) {
      const f = await holdFixture(p, db, "collection");
      const refund = await f.prepare(5000, 0);
      const e = refund.approval.entries[0];
      const check = async (free: number, j: number, h: number, s = 0) => {
        const state = await f.state();
        const payment = state.payments.find((p) => p.details.has(e.allocationKey))!;
        assert.equal(available(payment, e.allocationKey, payment.revision, 0n), BigInt(free));
        const line = state.installments.find((i) => i.purpose === "collection")!;
        assert.deepEqual(
          [line.free, line.J, line.H, line.S, line.gap],
          [free, j, h, s, h].map(BigInt),
        );
      };
      await check(10000, 0, 0);
      console.log("PASS FIN07 verified 100 collection and consent to refund 50");
      const { remittanceFixture } = await import("../helpers/finance-remittance");
      const r = await remittanceFixture(p, db, f, e);
      const remit = await r.prepare(8000);
      await assert.rejects(r.approve({ ...remit.approval, destinationRef: randomUUID() }), {
        status: 409,
      });
      if (remitFirst) {
        const count = async () =>
          (
            await db.query(`SELECT (SELECT count(*) FROM finance_events) events,(SELECT count(*) FROM finance_outflows) journal,
        (SELECT count(*) FROM finance_settlements) settlements,(SELECT count(*) FROM finance_settlement_allocations) parts,
        (SELECT count(*) FROM finance_receipts) receipts`)
          ).rows[0];
        const before = await count();
        await db.query(
          "ALTER TABLE finance_receipts ADD CONSTRAINT reject_remit CHECK(action<>'approve-settlement') NOT VALID",
        );
        try {
          await assert.rejects(remit.send(), { status: 503 });
        } finally {
          await db.query("ALTER TABLE finance_receipts DROP CONSTRAINT reject_remit");
        }
        assert.deepEqual(await count(), before);
        await db.query(`CREATE FUNCTION corrupt_remit() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN NEW.signature:=repeat('0',64); RETURN NEW; END $$;
          CREATE TRIGGER corrupt_remit BEFORE INSERT ON finance_receipts FOR EACH ROW EXECUTE FUNCTION corrupt_remit()`);
        try {
          await assert.rejects(remit.send(), { status: 503 });
        } finally {
          await db.query(
            "DROP TRIGGER corrupt_remit ON finance_receipts; DROP FUNCTION corrupt_remit()",
          );
        }
        assert.deepEqual(await count(), before);
      }
      const [winner, loser] = await allocationRace(p)(
        remitFirst ? remit.send : refund.send,
        remitFirst ? refund.send : remit.send,
      );
      if ("error" in winner) throw winner.error;
      assert.ok("error" in loser);
      assert.equal(Reflect.get(loser.error as object, "status"), 409);
      if (remitFirst) await check(2000, 8000, 0);
      else await check(5000, 0, 5000);
      console.log("PASS FIN07", remitFirst ? "remit first leaves 20" : "refund first leaves 50");
      if (!remitFirst) {
        await assert.rejects(r.prepare(5001), { status: 409 });
        const rest = await r.prepare(5000);
        await rest.send();
        await check(0, 5000, 5000);
        continue;
      }
      assert.deepEqual(await remit.send(), winner.value);
      await assert.rejects(r.approve({ ...remit.approval, expiresAt: f.a.f.x.f.at(2) }), {
        status: 409,
      });
      await remit.cancel();
      await check(10000, 0, 0);
      await assert.rejects(r.propose((await remit.attempt()).start), { status: 409 });
      const fresh = await r.prepare(8000);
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
        await assert.rejects(fresh.send(), { status: 503, outcome: "commit-unknown" });
      } finally {
        driver.drizzle.transaction = transaction;
      }

      const saved = await fresh.send();
      assert.deepEqual(await fresh.send(), saved);
      await check(2000, 8000, 0);
      const attempt = await fresh.attempt();
      await r.propose(attempt.start);
      await r.propose(attempt.unknown);
      await assert.rejects(fresh.cancel(), { status: 409 });
      await check(2000, 8000, 0);
      const id = await attempt.outgoing();
      await check(2000, 0, 0, 8000);
      await assert.rejects(f.prepare(5000, 0), { status: 409 });
      const demands = await db.query(
        "SELECT event_id FROM finance_outflows WHERE case_id=$1 AND action='request-refund' ORDER BY event_id",
        [f.base.caseID],
      );
      assert.equal(demands.rowCount, 2);
      const { remittanceGaps } = await import("../../src/server/finance/remittance-returns");
      const { financeStorage } = await import("../../src/server/finance/storage");
      const gaps = (objectID: number) =>
        financeStorage(p, true, (ctx) => remittanceGaps(ctx, f.base.caseID, objectID));
      const newRequest = Number(demands.rows[1].event_id);
      const expected = [
        { allocationKey: e.allocationKey, amountMinor: 3000n, originalEvents: [id] },
      ];
      assert.deepEqual(await gaps(newRequest), expected);
      assert.deepEqual(await gaps(refund.objectID), expected);
      const { outflowWork } = await import("../../src/server/finance/outflow-work");
      const queue = await outflowWork(p, f.proposer.user, f.base.caseID);
      assert.match(JSON.stringify(queue), /"待返还":"3000"/);
      await f.a.grant(Number(f.a.f.actor.id), "request-refund-for-case", 1);
      const ownerQueue = await outflowWork(p, f.a.f.actor, f.base.caseID);
      assert.match(JSON.stringify(ownerQueue), /"可申请":"10000"/);
      const accountant = (await f.a.f.make(randomUUID())).user;
      await f.a.grant(Number(accountant.id), "reconcile", 1);
      const outstanding = async () =>
        (await readOperatingFacts(p, accountant, f.base.caseID)).returns;
      assert.ok(e.kind === "installment" && "lineId" in e);
      const outstandingSource = [
        { originalEvents: [id], amountMinor: "3000", currency: "CNY", lineId: e.lineId },
      ];
      const beforeReturn = await outstanding();
      const wrong = await attempt.returned(id, 3000, 6, { attemptKey: randomUUID() });
      await assert.rejects(r.propose(wrong.record), { status: 409 });
      const back = await attempt.returned(id, 3000);
      await r.propose(back.record);
      await check(2000, 0, 0, 8000);
      assert.deepEqual(await gaps(newRequest), expected);
      const recordedReturn = await outstanding();
      await r.approve(back.verify);
      const completedReturn = await outstanding();
      assert.deepEqual(
        [beforeReturn, recordedReturn, completedReturn],
        [outstandingSource, outstandingSource, []],
      );
      assert.deepEqual(await gaps(newRequest), []);
      assert.deepEqual(await gaps(refund.objectID), []);
      await check(5000, 0, 0, 5000);
      await assert.rejects(r.propose((await attempt.returned(id, 5001, 8)).record), {
        status: 409,
      });
      const retry = await f.prepare(5000, 0);
      await retry.send();
      await check(0, 0, 5000, 5000);
      await r.revoke();
      await assert.rejects(r.propose(back.record), { status: 404 });
      console.log(
        "PASS unknown holds, verified beneficiary return restores 30, refund 50, no duplicate debit",
      );
    }
    const mixed = await holdFixture(p, db, "mixed");
    const invoice = await mixed.prepare(5000, 0);
    const fixture = await import("../helpers/finance-remittance");
    const account = await fixture.remittanceFixture(p, db, mixed, invoice.approval.entries[0]);
    const expires = new Date(Date.now() + 8000).toISOString();
    const soon = await account.prepare(1000, expires);
    await soon.send();
    await db.query(`CREATE FUNCTION delay_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_sleep(greatest(0,extract(epoch FROM '${expires}'::timestamptz-clock_timestamp()))+0.1); RETURN NEW; END $$;
      CREATE TRIGGER delay_attempt BEFORE INSERT ON finance_outflow_attempts FOR EACH ROW EXECUTE FUNCTION delay_attempt()`);
    try {
      await assert.rejects(account.propose((await soon.attempt()).start), { status: 409 });
    } finally {
      await db.query(
        "DROP TRIGGER delay_attempt ON finance_outflow_attempts; DROP FUNCTION delay_attempt()",
      );
    }
    await soon.cancel();
    const change = await mixed.cut!.prepare();
    await change.approve();
    await change.send();
    await change.confirm(await change.command());
    const { source } = await mixed.state();
    Object.assign(mixed.base, {
      termsVersion: source.version,
      termsDigest: source.digest,
      effectiveFingerprint: source.plan.effectiveFingerprint,
      expectedCaseRevision: await mixed.a.f.revision(),
    });
    const kept = await account.prepare(1000);
    await kept.send();

    console.log(
      "PASS expired start rolls back and retained collection survives an unrelated amendment",
    );
    const { attemptFixture } = await import("../helpers/finance-refund-attempts");
    const rental = await attemptFixture(p, db, "direct");
    const direct = rental.a.plan.lines[1];
    assert.equal(direct.payee.kind, "provider");
    const bill = await rental.approve(direct.amountMinor, 0);
    const part = await bill.part(0);
    const state = await rental.state();
    const group = state.groups.find((g) => g.payee.kind === "provider")!;
    assert.deepEqual([group.huaCash, group.service, group.collections], [0n, 0n, 0n]);
    await rental.execute(part.start(4));
    await assert.rejects(
      rental.execute((await part.evidence(5, { patch: { payee: { kind: "company" } } })).record),
      { status: 409 },
    );
    const paid = await part.evidence(5);
    await rental.execute(paid.record);
    await rental.review(paid.verify);
    assert.equal((await rental.state()).installments[2].R, BigInt(direct.amountMinor));
    assert.equal(
      (
        await db.query("SELECT count(*)::int n FROM finance_payables WHERE case_id=$1", [
          rental.base.caseID,
        ])
      ).rows[0].n,
      0,
    );
    const reader = (await rental.a.f.make(randomUUID())).user;
    await rental.a.grant(Number(reader.id), "reconcile", 1);
    const { correctionFixture } = await import("../helpers/finance-corrections-fixture");
    await assert.rejects(readOperatingFacts(p, reader, rental.base.caseID));
    await correctionFixture(p, db, rental.a, rental.a).grant(reader, rental.a, "reconcile");
    const directFact = (await readOperatingFacts(p, reader, rental.base.caseID)).entries[0];
    assert.deepEqual(directFact.refundSource?.payee, direct.payee);
    assert.equal(directFact.refundSource?.lineId, direct.lineId);
    assert.equal(directFact.refundSource?.purpose, "direct");
    assert.equal(directFact.refundSource?.depositNoted, true);
    const { directReceiptReview } = await import("../../src/server/finance/remittances");
    assert.equal(directReceiptReview(state, part.hold.allocationKey, direct.payee), "external");
    assert.equal(
      directReceiptReview(state, part.hold.allocationKey, { kind: "private" }),
      "manual-review",
    );
    console.log(
      "PASS T27 verified agency deposit and external refund, private receipt requires manual review",
    );
    await (await import("../helpers/finance-storage-fixture")).restore(db);
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

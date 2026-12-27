import type { PostgresAdapter } from "@payloadcms/db-postgres";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";
await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-settlement");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { serviceBasis } = await import("../../src/server/finance/service-evidence");
    const { supplierJourney } = await import("../helpers/finance-journey");
    const { supplierFixture } = await import("../helpers/finance-supplier-payable");
    const success = await supplierJourney(p, db);
    const f = await supplierFixture(p, db, success);
    const { a } = success.x;
    const first = await f.item();
    const second = await f.item(true);
    const issue = async (item: typeof first, patch: object = {}, factory = f) => {
      const now = new Date().toISOString();
      const source = item.record({ acceptedAt: now, dueAt: now, ...patch });
      await factory.send(source);
      const basis = await financeStorage(p, true, (ctx) =>
        serviceBasis(ctx, item.itemID, source.segmentKey),
      );
      assert.equal(basis.status, "verified");
      const proposal = factory.proposal(basis.fields);
      const saved = await factory.propose(proposal);
      const id = (
        await db.query("SELECT payable_id FROM finance_payables WHERE event_id=$1", [
          saved.objectID,
        ])
      ).rows[0].payable_id as number;
      const approve = () => factory.approve(factory.approval(proposal, saved.objectID));
      return { id, objectID: saved.objectID, fields: basis.fields, approve };
    };
    const one = await issue(first, { dueAt: a.f.x.f.at(1) });
    const two = await issue(second);
    assert.equal(one.fields.amountMinor, 10000);
    assert.equal(two.fields.amountMinor, 24000);
    console.log("PASS T18 earned 100 and 240 on distinct contracts");
    const { settlementPosition } = await import("../../src/server/finance/settlements");
    const caseID = a.f.caseID;
    const read = (id: number) =>
      financeStorage(p, true, (ctx) => settlementPosition(ctx, caseID, id));
    assert.equal((await read(two.id)).status, "draft");
    await one.approve();
    await two.approve();
    assert.equal((await read(one.id)).status, "approved");
    assert.equal((await read(two.id)).status, "due");
    assert.equal((await read(two.id)).available, 24000n);

    const { settlementFixture } = await import("../helpers/finance-settlement");
    const s = await settlementFixture(p, db, a, f.base);
    await assert.rejects(s.prepare(one, 100), { status: 409 });
    const entry = await s.entry(two.id, 10000);
    await assert.rejects(s.send(s.request(one.fields.beneficiaryRef, [entry])), { status: 404 });
    await assert.rejects(
      s.send(s.request(two.fields.beneficiaryRef, [{ ...entry, currency: "USD" }])),
      { status: 404 },
    );
    await assert.rejects(
      s.send(s.request(two.fields.beneficiaryRef, [{ ...entry, allocationRevision: 9 }])),
      { status: 409 },
    );
    const pay = await s.prepare(two, 10000);
    const duplicate = await s.prepare(two, 10000);
    await pay.approve();
    await assert.rejects(duplicate.approve(), { status: 409 });
    const task = await pay.attempt();
    await s.send(task.start);
    await s.send(task.unknown);
    await assert.rejects(s.send(task.cancel), { status: 409 });
    const invalid = await task.proof(4, undefined, { amountMinor: 10001 });
    await assert.rejects(s.send(invalid.record), { status: 409 });
    const bank = await task.proof(4);
    await s.send(bank.record);
    assert.equal((await read(two.id)).held, 10000n);
    const verified = await s.review(bank.verify);
    assert.deepEqual(await s.review(bank.verify), verified);
    assert.equal((await read(two.id)).status, "partially-settled");
    assert.equal((await read(two.id)).settled, 10000n);
    const { readOperatingFacts } = await import("../../src/server/finance/operating-facts");
    const reader = (await a.f.make(randomUUID())).user;
    await a.grant(Number(reader.id), "reconcile", 1);
    const file = await s.dispute(two, 10000, 16000);
    const report = await readOperatingFacts(p, reader, caseID);
    assert.deepEqual(
      report.obligations.map((o) => [o.approvedMinor, o.paidMinor, o.disputedMinor]),
      [
        ["10000", "0", "0"],
        ["24000", "10000", "6000"],
      ],
    );
    assert.deepEqual(
      report.entries.map((e) => [e.purpose, e.amountMinor]),
      [
        ["service", "10000"],
        ["service", "24000"],
        ["settlement", "10000"],
      ],
    );
    assert.deepEqual(report.entries.at(-1)?.portions, [
      { payableID: two.id, amountMinor: "10000" },
    ]);
    assert.equal(
      new Set(report.delivery.map((d) => d.sourceVersion + "/" + d.lineId)).size,
      report.delivery.length,
    );
    assert.equal(report.delivery.filter((d) => d.approvedSegments.length > 0).length, 2);
    console.log(
      "PASS G2 two supplier cost sources, partial payment, dispute and actual allocations",
    );
    assert.equal((await read(two.id)).available, 8000n);
    await assert.rejects(s.prepare(two, 8001), { status: 409 });
    const other = await s.prepare(two, 8000);
    await other.approve();
    const pending = await other.attempt();
    assert.equal((await read(two.id)).available, 0n);
    console.log(
      "PASS T12/T18 240 less paid 100 and disputed 60 leaves 80; only approved portion held",
    );
    const close = await file.resolve("release");
    await assert.rejects(
      s.send({ ...close, expectedActorID: s.actorID, operationKey: randomUUID() }),
      { status: 403 },
    );
    await assert.rejects(s.review(await file.resolve("release", { disputeID: 9999999 })), {
      status: 409,
    });
    await s.review(close);
    await s.send(pending.start);
    await s.review((await pending.proof()).fail);
    const prior = await s.prepare(two, 6000);
    await prior.approve();
    const stale = await prior.attempt();
    const conflict = await s.dispute(two, 10000, 16000);
    await assert.rejects(s.send(stale.start), { status: 409 });
    await s.review(await conflict.resolve("release"));
    await assert.rejects(s.send(stale.start), { status: 409 });
    await s.send(stale.cancel);
    assert.equal((await read(two.id)).available, 14000n);
    console.log("PASS T30 independent appeal does not reactivate withdrawn authority");
    const next = await supplierJourney(p, db);
    const fixture = await supplierFixture(p, db, next);
    const b = await fixture.item(true);
    const left = await issue(b, { from: 0, to: 60, unitMinor: 50000 }, fixture);
    const right = await issue(b, { from: 60, to: 120, unitMinor: 50000 }, fixture);
    await left.approve();
    await right.approve();
    const m = await settlementFixture(p, db, next.x.a, fixture.base);
    const entries = [await m.entry(left.id, 30000), await m.entry(right.id, 50000)];
    const batch = m.request(left.fields.beneficiaryRef, entries);
    await assert.rejects(
      m.send({ ...batch, entries: [entries[0], { ...entries[1], payableID: two.id }] }),
      { status: 404 },
    );
    await assert.rejects(
      m.send({ ...batch, entries: [entries[0], { ...entries[1], currency: "USD" }] }),
      { status: 400 },
    );
    await assert.rejects(m.send({ ...batch, entries: [entries[0], entries[0]] }), { status: 400 });
    const joint = await m.propose(batch);
    const before = async () =>
      (
        await db.query(`SELECT (SELECT count(*) FROM finance_events) events,
 (SELECT count(*) FROM finance_receipts) receipts,(SELECT count(*) FROM finance_settlements) settlements,
 (SELECT count(*) FROM finance_settlement_allocations) parts`)
      ).rows[0];
    const mark = await before();
    await db.query(
      "ALTER TABLE finance_receipts ADD CONSTRAINT reject_settlement CHECK(action<>'approve-settlement') NOT VALID",
    );
    try {
      await assert.rejects(joint.approve(), { status: 503 });
    } finally {
      await db.query("ALTER TABLE finance_receipts DROP CONSTRAINT reject_settlement");
    }
    assert.deepEqual(await before(), mark);
    await db.query(`CREATE FUNCTION corrupt_settlement() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN NEW.signature:=repeat('0',64); RETURN NEW; END $$;
 CREATE TRIGGER corrupt_settlement BEFORE INSERT ON finance_receipts FOR EACH ROW EXECUTE FUNCTION corrupt_settlement()`);
    try {
      await assert.rejects(joint.approve(), { status: 503 });
    } finally {
      await db.query(
        "DROP TRIGGER corrupt_settlement ON finance_receipts; DROP FUNCTION corrupt_settlement()",
      );
    }
    assert.deepEqual(await before(), mark);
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
      await assert.rejects(joint.approve(), { status: 503, outcome: "commit-unknown" });
    } finally {
      driver.drizzle.transaction = transaction;
    }

    const saved = await joint.approve();
    assert.deepEqual(await joint.approve(), saved);
    assert.equal((await m.read(right.id)).held, 50000n);
    const payment = await joint.attempt();
    await m.send(payment.start);
    const wrong = await payment.proof(3, undefined, { amountMinor: 30000 });
    await assert.rejects(m.send(wrong.record), { status: 409 });
    const proof = await payment.proof();
    await m.send(proof.record);
    await m.review(proof.verify);
    assert.equal((await m.read(right.id)).status, "settled");
    assert.equal((await m.read(left.id)).available, 20000n);
    console.log(
      "PASS one 800 disbursement settles 300 and 500 atomically; failed audit and lost response",
    );
    const rest = await m.prepare(left, 12000);
    await rest.approve();
    assert.equal((await m.read(left.id)).available, 8000n);
    const processing = await rest.attempt();
    await m.send(processing.start);
    await m.send(processing.unknown);
    const contested = await m.dispute(left, 25000, 50000);
    const overlap = await m.read(left.id);
    assert.deepEqual(
      [overlap.held, overlap.disputed, overlap.available, overlap.recovery],
      [12000n, 8000n, 0n, 0n],
    );
    await m.review((await processing.proof(4)).fail);
    assert.equal((await m.read(left.id)).held, 0n);
    const reduction = await contested.resolve("reduce");
    const resolved = await m.review(reduction);
    assert.deepEqual(await m.review(reduction), resolved);
    const reduced = await m.read(left.id);
    assert.deepEqual([reduced.available, reduced.settled, reduced.recovery], [0n, 30000n, 5000n]);
    await assert.rejects(m.prepare(left, 1), { status: 409 });
    assert.equal((await m.read(right.id)).recovery, 0n);
    console.log(
      "PASS 500 paid 300 held 120 available 80; confirmed failure then less 250 recovers 50",
    );

    const { attemptFixture } = await import("../helpers/finance-refund-attempts");
    const { partnerFixture } = await import("../helpers/finance-commission");
    const { allocationRace } = await import("../helpers/finance-allocate-fixture");
    const order = await attemptFixture(p, db, "commission");
    const partner = await partnerFixture(p, order);
    const signed = partner.request(null, 0, 1000, undefined, undefined, order.a.f.x.f.at(-1));
    const posted = await partner.propose(signed);
    await partner.approve(partner.review(signed, posted.objectID));
    const active = await partner.status();
    assert.equal(active.status, "known");
    const commission = {
      id: active.accounts[0].payableID,
      objectID: posted.objectID,
      fields: signed,
    };
    const desk = await settlementFixture(p, db, order.a, order.base);
    const old = await desk.prepare(commission, 8000);
    await old.approve();
    const oldAttempt = await old.attempt();
    const firstRefund = await order.prepare(5000, 0);
    const [held, paused] = await allocationRace(p)(firstRefund.send, () =>
      desk.send(oldAttempt.start),
    );
    if ("error" in held) throw held.error;
    assert.ok("error" in paused);
    assert.equal((paused.error as { status: number }).status, 409);
    await order.execute(await firstRefund.cancel(0));
    await assert.rejects(desk.send(oldAttempt.start), { status: 409 });
    await desk.send(oldAttempt.cancel);
    const fresh = await desk.prepare(commission, 8000);
    await fresh.approve();
    const last = await fresh.attempt();
    const secondRefund = await order.prepareAttempt(5000, 0);
    const [running, refund] = await allocationRace(p)(
      () => desk.send(last.start),
      secondRefund.send,
    );
    if ("error" in running) throw running.error;
    if ("error" in refund) throw refund.error;
    await desk.send(last.unknown);
    const outbound = await last.proof(4);
    await desk.send(outbound.record);
    const part = await secondRefund.part(0);
    await order.execute(part.start(4));
    const repeated = await part.evidence(5, { ref: outbound.record.reference.toLowerCase() });
    await assert.rejects(order.execute(repeated.record), { status: 409 });
    const result = await part.evidence(5);
    await order.execute(result.record);
    await order.review(result.verify);
    await desk.review(outbound.verify);
    const actual = await desk.read(commission.id);
    assert.deepEqual([actual.settled, actual.recovery, actual.available], [8000n, 500n, 0n]);
    const reviewer = (await order.a.f.make(randomUUID())).user;
    await order.a.grant(Number(reviewer.id), "reconcile", 1);
    await assert.rejects(readOperatingFacts(p, reader, order.a.f.caseID));
    const inputs = await readOperatingFacts(p, reviewer, order.a.f.caseID);
    assert.deepEqual(
      inputs.obligations.map((o) => [o.kind, o.paidMinor, o.recoveryMinor]),
      [["commission", "8000", "500"]],
    );
    assert.deepEqual(
      inputs.entries.filter((e) => e.purpose === "adjustment").map((e) => e.amountMinor),
      ["500"],
    );
    assert.equal(
      new Set(
        inputs.entries.map((e) => e.sourceType + "/" + e.event + "/" + e.purpose + "/" + e.version),
      ).size,
      inputs.entries.length,
    );
    console.log("PASS G2 paid commission, adjustment and amount to recover remain separate");
    const final = await partner.status();
    assert.equal(final.status, "known");
    assert.equal(final.accounts[0].recoverable, 500n);
    console.log(
      "PASS refund wins vs start; start wins then verified payment produces isolated recovery; same reference rejected",
    );
    const { holdFixture } = await import("../helpers/finance-refund-holds");
    const { remittanceFixture } = await import("../helpers/finance-remittance");
    const { parseOutflow } = await import("../../src/lib/finance/outflow-protocol");
    const { digestOutflow } = await import("../../src/lib/finance/digest");
    const queued = await s.prepare(two, 1000);
    await queued.approve();
    const waiting = await queued.attempt();
    const open = second.record({ dispute: "open" });
    await f.send(open);
    await assert.rejects(s.prepare(two, 500), { status: 409 });
    assert.equal((await read(two.id)).available, 0n);
    await f.send(
      second.record(
        { disputeRef: open.proof.disputeRef },
        open.segmentKey,
        digestOutflow(parseOutflow(open)),
      ),
    );
    await assert.rejects(s.send(waiting.start), { status: 409 });
    await s.send(waiting.cancel);
    assert.equal((await read(two.id)).available, 14000n);
    for (const account of [8, 7]) {
      const split = await holdFixture(p, db, "collection", account);
      const [e1, e2] = (await split.prepare(1000, 1000)).approval.entries;
      const x = await remittanceFixture(p, db, split, e1, { amount: 5000 });
      const y = await remittanceFixture(p, db, split, e2, { amount: 5000, linked: x });
      const batchDesk = await settlementFixture(p, db, split.a, split.base);
      const combined = {
        ...batchDesk.request(x.beneficiaryRef, [
          await batchDesk.entry(x.payableID, 1000),
          await batchDesk.entry(y.payableID, 1000),
        ]),
        destinationRef: x.destinationRef,
      };
      if (account === 8) {
        await assert.rejects(batchDesk.send(combined), { status: 409 });
        continue;
      }
      const sameAccount = await batchDesk.propose(combined);
      await sameAccount.approve();
      const transfer = await sameAccount.attempt();
      await batchDesk.send(transfer.start);
      const settled = await transfer.proof();
      await batchDesk.send(settled.record);
      await batchDesk.review(settled.verify);
      const line = (await split.state()).installments[3];
      assert.deepEqual([line.J, line.S, line.free], [0n, 2000n, 8000n]);
    }
    const single = await holdFixture(p, db, "collection");
    const info = (await single.prepare(1000, 0)).approval.entries[0];
    const expires = new Date(Date.now() + 12000).toISOString();
    const r = await remittanceFixture(p, db, single, info, { validUntil: expires });
    const r1 = await r.prepare(4000);
    const r2 = await r.prepare(4000);
    await r1.send();
    await assert.rejects(r2.send(), { status: 409 });
    const ongoing = await r1.attempt();
    await r.propose(ongoing.start);
    await r.propose(ongoing.unknown);
    await db.query(
      "SELECT pg_sleep(greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp()))+0.05)",
      [expires],
    );
    const expired = await financeStorage(p, true, (ctx) =>
      settlementPosition(ctx, single.base.caseID, r.payableID),
    );
    assert.deepEqual([expired.held, expired.available], [4000n, 0n]);
    await ongoing.outgoing();
    const afterExpiry = await financeStorage(p, true, (ctx) =>
      settlementPosition(ctx, single.base.caseID, r.payableID),
    );
    assert.deepEqual(
      [afterExpiry.held, afterExpiry.settled, afterExpiry.available],
      [0n, 4000n, 0n],
    );
    console.log(
      "PASS later supplier dispute, common remittance account, stale approval and expired projection",
    );
    await s.revoke();
    await assert.rejects(s.send(pay.proposal), { status: 404 });
    const { restore } = await import("../helpers/finance-storage-fixture");
    await restore(db);
    console.log("PASS revoked replay and PG15 restore");
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

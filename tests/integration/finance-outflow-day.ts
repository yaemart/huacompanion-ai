import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";
await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-outflow-day");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { sql } = await import("@payloadcms/db-postgres");
    const { readFinance } = await import("../../src/server/finance/read");
    const { allocationFixture } = await import("../helpers/finance-allocate-fixture");
    const { refundHistory } = await import("../helpers/finance-outflow-read");
    const migration = await import("../../src/migrations/20261226_143000_finance_outflow_day");
    const adapter = {
      db: { execute: (statement: string) => db.query(statement) },
    } as unknown as MigrateDownArgs & MigrateUpArgs;
    await db.query("BEGIN");
    try {
      await migration.down(adapter);
      await migration.up(adapter);
    } finally {
      await db.query("ROLLBACK");
    }
    const a = await allocationFixture(p, db);
    const { caseID, independent } = a.f;
    const payment = await a.pay(100);
    const original = await a.command(payment, a.part(0, 0, 100));
    await a.send(original);
    const h = await refundHistory(p, a, original);
    await h.approve();
    await h.begin();
    await h.unknown();
    await a.grant(Number(independent.id), "read-evidence", 3);
    const revoke = await a.grant(Number(independent.id), "reconcile", 4);
    const day = {
      channel: "fixture-bank",
      merchantAccountID: 1,
      payee: { kind: "company" as const },
      currency: "CNY" as const,
      businessDate: "2026-12-23",
    };
    const statement = (id: number, scope: typeof day, rows: unknown) =>
      financeStorage(p, false, async ({ query }) => {
        await query(sql`INSERT INTO finance_statements(case_id,provider,channel,account,currency,business_day,entries)
 VALUES(${id},0,${scope.channel},${scope.merchantAccountID},${scope.currency},${scope.businessDate}::date,${JSON.stringify(rows)}::jsonb)`);
      });
    await statement(caseID, day, []);
    const preview = async () => (await readFinance(p, independent, { caseID, day })).day!;
    const unknown = await preview();
    assert.equal(unknown.rows.length, 0);
    assert.equal(unknown.outflow.pending[0].status, "unknown");
    console.log("PASS unknown is pending, never a second debit");
    await h.record();
    const recorded = await preview();
    assert.deepEqual(recorded.rows[0].issues, ["unverified", "missing-evidence"]);
    assert.equal(recorded.outflow.paidMinor, "0");
    await h.verify();
    const missing = await preview();
    assert.equal(missing.rows.length, 1);
    const line = missing.rows[0];
    assert.deepEqual(line.issues, ["missing-evidence"]);
    assert.equal(line.paymentID, payment.objectID);
    assert.equal(line.portions?.[0].kind, "service");
    assert.equal(line.occurredUTC, "2026-12-23T02:30:00.000Z");
    assert.notEqual(line.bookingDay, line.businessDate);
    const bank = {
      direction: "outbound",
      amountMinor: 30,
      reference: h.external.reference.toLowerCase(),
      occurredAt: h.external.occurredAt,
      status: "settled",
    };
    await statement(caseID, day, [
      { ...bank, status: "unknown", amountMinor: 31 },
      bank,
      { ...bank, direction: "inbound" },
    ]);
    const dup = await preview();
    assert.deepEqual(dup.rows[0].issues, ["unknown", "mismatch", "duplicate"]);
    assert.deepEqual(dup.rows[2].issues, ["unmatched"]);
    assert.equal(dup.outflow.paidMinor, "30");
    assert.equal(dup.outflow.pending.length, 0);
    assert.ok(!JSON.stringify(dup).includes(h.external.reference));
    const command = async (report: typeof dup) => ({
      protocol: "finance-v1",
      caseID,
      expectedCaseRevision: await a.f.revision(),
      action: "reconcile",
      ...day,
      expectedActorID: independent.id,
      expectedRevision: 0,
      objectID: null,
      operationKey: randomUUID(),
      cutoffEventID: report.cutoffEventID,
      sourceDigest: report.sourceDigest,
    });
    const cmd = await command(dup);
    const { allocationRace } = await import("../helpers/finance-allocate-fixture");
    const race = async (first: typeof cmd, second: typeof cmd) => {
      const [winner, stale] = await allocationRace(p)(
        () => a.send(first),
        () => a.send(second),
      );
      if ("error" in winner) throw winner.error;
      assert.ok("error" in stale);
      assert.equal((stale.error as { status: number }).status, 409);
      assert.deepEqual(await a.send(first), winner.value);
    };
    await race(cmd, await command(dup));
    const receipt = await a.send(cmd);
    assert.deepEqual(await a.send(cmd), receipt);
    await assert.rejects(a.send({ ...cmd, sourceDigest: missing.sourceDigest }), { status: 409 });
    assert.equal((await readFinance(p, independent, { caseID })).payments[0].held, true);
    await statement(caseID, day, [bank]);
    await assert.rejects(a.send(await command(dup)), { status: 409 });
    const clear = await preview();
    assert.equal(clear.rows[0].originalOffset, "+08:00");
    assert.deepEqual(clear.rows[0].issues, []);
    assert.equal(clear.previous?.eventID, receipt.objectID);
    const follow = await command(clear);
    await race({ ...follow, operationKey: randomUUID() }, follow);
    const second = (await preview()).previous!;
    assert.equal(second.revision, 2);
    assert.equal((await readFinance(p, independent, { caseID })).payments[0].held, false);
    console.log(
      "PASS split directions, verified once, signed revision after late statement, selective release",
    );
    const search = { caseID, day, outflowSearch: "service", limit: 1 };
    const page = await readFinance(p, independent, search);
    assert.equal(page.total, 1);
    assert.equal(page.day, undefined);
    assert.equal(page.outflowPage?.[0].eventID, line.eventID);
    assert.equal(
      (await readFinance(p, independent, { ...search, offset: 1 })).outflowPage?.length,
      0,
    );
    assert.equal(
      (await readFinance(p, independent, { ...search, outflowSearch: h.external.reference })).total,
      0,
    );
    await assert.rejects(readFinance(p, a.f.actor, search));
    const query = { caseID, day, outflowEvidenceEventID: line.eventID };
    await db.query(`CREATE FUNCTION stop_read() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN RAISE EXCEPTION 'fictional outage'; END $$;
 CREATE TRIGGER stop_read BEFORE INSERT ON finance_outflow_reads FOR EACH ROW EXECUTE FUNCTION stop_read()`);
    try {
      await assert.rejects(readFinance(p, independent, query), { status: 503 });
    } finally {
      await db.query("DROP TRIGGER stop_read ON finance_outflow_reads");
    }
    assert.equal(
      (await readFinance(p, independent, query)).outflowEvidence?.reference,
      h.external.evidence.reference,
    );
    assert.equal(
      (
        await db.query(
          "SELECT * FROM finance_outflow_reads WHERE case_id=$1 AND staff_id=$2 AND event_id=$3",
          [caseID, independent.id, line.eventID],
        )
      ).rowCount,
      1,
    );
    await assert.rejects(migration.down(adapter), { code: "23514" });
    await revoke();
    await assert.rejects(readFinance(p, independent, query));
    await assert.rejects(readFinance(p, independent, search));
    await assert.rejects(a.send(cmd));
    console.log("PASS scoped count, audit or rollback, revocation, protected downgrade");

    const collection = await a.command(await a.pay(100), a.part(2, 0, 100));
    await a.send(collection);
    const remit = await refundHistory(p, a, collection, 80);
    await remit.remit();
    await remit.begin();
    await remit.record();
    await remit.verify();
    await remit.returnRemittance(false);
    const auditor = (await a.f.make(randomUUID())).user;
    await a.grant(Number(auditor.id), "reconcile", 1);
    const remitted = (await readFinance(p, auditor, { caseID, day })).day!;
    assert.equal(remitted.outflow.returnedMinor, "20");
    assert.equal(remitted.outflow.paidMinor, "110");
    assert.equal(
      remitted.rows.find((m) => m.kind === "remittance-return")?.portions?.[0].paymentID,
      collection.objectID,
    );
    console.log("PASS remittance return is traced to the collection, gross paid is unchanged");
    const { attemptFixture } = await import("../helpers/finance-refund-attempts");
    const { partnerFixture } = await import("../helpers/finance-commission");
    const { settlementFixture } = await import("../helpers/finance-settlement");
    const { financeCommand } = await import("../../src/server/finance/commands");
    const { quoteLocalTime } = await import("../../src/lib/quote-time");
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
    const clerk = (await order.a.f.make(randomUUID())).user;
    await order.a.grant(Number(clerk.id), "reconcile", 1);
    const part = await desk.prepare(commission, 3000);
    await part.approve();
    const attempt = await part.attempt();
    const past = { ...day, businessDate: "2025-02-01", merchantAccountID: 7 };
    await statement(order.a.f.caseID, past, []);
    const snapshot = async () =>
      (await readFinance(p, clerk, { caseID: order.a.f.caseID, day: past })).day!;
    const reserved = await snapshot();
    assert.equal(reserved.outflow.payables[0].heldMinor, "3000");
    await desk.send(attempt.start);
    const proof = await attempt.proof();
    await desk.send(proof.record);
    await desk.review(proof.verify);
    const paid = await snapshot();
    const verification = Number(
      (
        await db.query("SELECT event_id FROM finance_receipts WHERE operation_key=$1", [
          proof.verify.operationKey,
        ])
      ).rows[0].event_id,
    );
    assert.equal(paid.outflow.paidMinor, "0");
    assert.equal(paid.outflow.payables[0].settledMinor, "3000");
    const id = order.a.f.caseID;
    const { reference, occurredAt, merchantAccountID, amountMinor } = proof.record;
    const scope = {
      ...day,
      merchantAccountID,
      businessDate: quoteLocalTime(occurredAt).slice(0, 10),
    };
    const q = { caseID: id, day: scope };
    await statement(id, scope, []);
    const current = async () => (await readFinance(p, clerk, q)).day!;
    const report = await current();
    assert.equal(report.outflow.payables[0].status, "partially-settled");
    assert.equal(report.outflow.paidMinor, "3000");
    assert.equal(report.rows.find((r) => r.eventID)?.portions?.[0].payableID, commission.id);
    await assert.rejects(
      readFinance(p, clerk, {
        ...q,
        outflowEvidenceEventID: report.rows.find((r) => r.eventID)?.eventID,
      }),
    );
    await assert.rejects(readFinance(p, clerk, search));
    const exportQuery = { ...q, beneficiaryRef: signed.beneficiaryRef };
    assert.equal(
      (await readFinance(p, clerk, { ...exportQuery, beneficiaryRef: randomUUID() })).total,
      0,
    );
    const sign = async (r: typeof report) =>
      financeCommand(p, clerk, {
        ...cmd,
        ...scope,
        caseID: id,
        expectedActorID: clerk.id,
        expectedCaseRevision: await order.a.f.revision(),
        operationKey: randomUUID(),
        sourceDigest: r.sourceDigest,
        cutoffEventID: r.cutoffEventID,
      });
    const prior = (await desk.read(commission.id)).available;
    assert.ok(prior > 0n);
    await sign(report);
    assert.equal((await desk.read(commission.id)).available, 0n);
    await assert.rejects(desk.prepare(commission, 1), { status: 409 });
    const priorEntries = (
      await db.query(
        "SELECT command FROM finance_payments WHERE case_id=$1 AND command->>'action'='register-payment'",
        [id],
      )
    ).rows
      .map((row) => row.command)
      .filter((c) => quoteLocalTime(c.occurredAt).slice(0, 10) === scope.businessDate)
      .map((c) => ({
        reference: c.reference,
        amountMinor: c.amountMinor,
        occurredAt: c.occurredAt,
        status: "settled",
      }));
    await statement(id, scope, [...priorEntries, { ...bank, reference, occurredAt, amountMinor }]);
    await sign(await current());
    assert.equal((await desk.read(commission.id)).available, prior);
    assert.deepEqual((await readFinance(p, clerk, exportQuery)).statement, [
      {
        currency: "CNY",
        businessDate: scope.businessDate,
        kind: "commission",
        direction: "outbound",
        amountMinor: "3000",
      },
    ]);
    console.log(
      "PASS scoped commission hold and release, no customer fields on anonymous statement",
    );
    const reduction = await order.approve(5000, 0);
    const slice = await reduction.part(0);
    await order.execute(slice.start(4));
    const evidence = await slice.evidence(5);
    await order.execute(evidence.record);
    await order.review(evidence.verify);
    const adjusted = (await snapshot()).outflow.payables[0];
    const labels = await import("../../src/components/finance/desk-client");
    assert.deepEqual(
      {
        approved: reserved.cutoffEventID >= attempt.start.hold.approvalID,
        verified: paid.cutoffEventID >= verification,
        original: adjusted.amountMinor,
        net: adjusted.netMinor,
        refund: labels.movementLabel(line),
      },
      {
        approved: true,
        verified: true,
        original: "8000",
        net: "7500",
        refund: "退款出款 #" + line.eventID + " · 原付款 #" + line.paymentID,
      },
    );
    console.log("PASS approval and cross-day verification cutoffs, net payable, refund direction");
    const { recoveryFixture } = await import("../helpers/finance-refund-reversal");
    const f = await attemptFixture(p, db, "hundred");
    const batch = await f.approve(3000, 0);
    const destination = await batch.part(0);
    await f.execute(destination.start(4));
    const done = await destination.evidence(5);
    await f.execute(done.record);
    await f.review(done.verify);
    assert.equal((await f.overview(batch.objectID)).destinations[0].verifiedMinor, 3000);
    const recovery = await recoveryFixture(p, db, f, destination);
    const reversal = await recovery.proof();
    await f.execute(reversal.request);
    await f.review(reversal.review);
    assert.equal((await f.overview(batch.objectID)).destinations[0].reversedMinor, 3000);
    const reviewer = (await f.a.f.make(randomUUID())).user;
    await f.a.grant(Number(reviewer.id), "reconcile", 1);
    const recoveryDay = {
      ...day,
      merchantAccountID: 7,
      businessDate: quoteLocalTime(new Date().toISOString()).slice(0, 10),
    };
    await statement(f.a.f.caseID, recoveryDay, []);
    const r = (await readFinance(p, reviewer, { caseID: f.a.f.caseID, day: recoveryDay })).day!;
    assert.equal(r.outflow.returnedMinor, "3000");
    assert.equal(r.rows.find((item) => item.kind === "refund-reversal")?.direction, "inbound");
    console.log("PASS verified refund reversal stays separate from gross payments");
    await db.query("ALTER TABLE finance_reconciliations DISABLE TRIGGER finance_append");
    try {
      await db.query("UPDATE finance_reconciliations SET report='{}' WHERE event_id=$1", [
        second.eventID,
      ]);
    } finally {
      await db.query("ALTER TABLE finance_reconciliations ENABLE TRIGGER finance_append");
    }
    await assert.rejects(readFinance(p, independent, { caseID }), { status: 503 });
    console.log("PASS damaged report fails closed");
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

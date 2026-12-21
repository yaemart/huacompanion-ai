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
    const { financeCommand, readFinanceReceipt } =
      await import("../../src/server/finance/commands");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { sql } = await import("@payloadcms/db-postgres");
    const a = await allocationFixture(p, db);
    const { actor, independent, boss, caseID, body, principal, x } = a.f;
    const { at } = x.f;
    const { readFinance, readCustomerFunds } = await import("../../src/server/finance/read");
    const q = { caseID };
    const peer = await allocationFixture(p, db, true);
    assert.equal((await readFinance(p, peer.f.independent, q)).total, 0);
    await assert.rejects(readCustomerFunds(p, principal, caseID));
    const base = { protocol: "finance-v1", caseID, expectedCaseRevision: await a.f.revision() };
    await financeCommand(p, boss, {
      ...base,
      action: "grant-customer",
      expectedActorID: boss.id,
      targetCustomerID: body.expectedCustomerID,
      operationKey: randomUUID(),
      grantRevision: 0,
      capability: "view-funds",
      startsAt: at(-1),
      expiresAt: at(3),
    });
    const when = "2025-01-01T16:15:00.000Z";
    const { quoteV3ReportingMetrics } = await import("../../src/server/reporting/quote-metrics");
    const { summarize } = await import("../../src/lib/reporting");
    const metrics = () =>
      financeStorage(p, true, async ({ req }) => {
        const inquiry = x.f.own.inquiry;
        const rows = await quoteV3ReportingMetrics(p, req, new Map([[caseID, inquiry.id]]), 100);
        return summarize([inquiry], [], rows).funnel;
      });
    const before = await metrics();
    assert.equal(before.won, 1);
    await peer.pay(200, when);
    const direct = await readFinance(p, peer.f.independent, { caseID: peer.f.caseID });
    assert.equal(direct.payments[0].class, "direct");
    assert.equal(direct.payments[0].verifiedMinor, "200");
    assert.equal(
      (
        await readFinance(p, peer.f.independent, {
          caseID: peer.f.caseID,
          lineId: peer.plan.lines[0].lineId,
        })
      ).total,
      0,
    );
    const payment = await a.pay(200, when);
    const paid = await a.send(await a.command(payment, a.part(0, 0, 100)));
    const other = await a.pay(200, when);
    const customer = await readCustomerFunds(p, principal, caseID);
    assert.equal(customer.installments[0].coveredMinor, "100");
    assert.doesNotMatch(
      JSON.stringify(customer),
      /reference|merchant|providerID|evidence|cost|payer|rootID|paymentID|teamID/i,
    );
    assert.equal((await readFinance(p, actor, q)).payments.length, 0);
    assert.equal(
      (await readFinance(p, actor, { ...q, offset: 1, limit: 1 })).installments.length,
      1,
    );
    await assert.rejects(
      readFinance(p, independent, { ...q, evidencePaymentID: payment.objectID }),
    );
    await a.grant(Number(independent.id), "read-evidence", 3);
    await db.query(`CREATE FUNCTION audit_stop() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'fictional audit unavailable'; END $$;
    CREATE TRIGGER audit_stop BEFORE INSERT ON finance_evidence_reads FOR EACH ROW EXECUTE FUNCTION audit_stop()`);
    try {
      await assert.rejects(
        readFinance(p, independent, { ...q, evidencePaymentID: payment.objectID }),
        { status: 503 },
      );
    } finally {
      await db.query(
        "DROP TRIGGER audit_stop ON finance_evidence_reads; DROP FUNCTION audit_stop()",
      );
    }
    const evidence = await readFinance(p, independent, {
      ...q,
      evidencePaymentID: payment.objectID,
    });
    assert.ok(evidence.evidence?.reference);
    assert.equal(
      (await db.query("SELECT payment_id FROM finance_evidence_reads")).rows[0].payment_id,
      payment.objectID,
    );
    const revoke = await a.grant(Number(independent.id), "reconcile", 4);
    const scope = {
      businessDate: "2025-01-02",
      channel: "fixture-bank",
      merchantAccountID: 7,
      payee: { kind: "company" as const },
      currency: "CNY" as const,
    };
    const entries = (
      await db.query(
        "SELECT command->>'reference' AS reference FROM finance_payments WHERE case_id=$1 ORDER BY id",
        [caseID],
      )
    ).rows.map((r) => ({
      reference: r.reference,
      amountMinor: 200,
      occurredAt: "2025-01-02T00:15:00+08:00",
      status: "settled",
    }));
    const statement = async (rows: unknown) =>
      financeStorage(p, false, async ({ query }) => {
        await query(sql`INSERT INTO finance_statements(case_id,provider,channel,account,currency,business_day,entries)
 VALUES(${caseID},0,'fixture-bank',7,'CNY','2025-01-02',${JSON.stringify(rows)}::jsonb)`);
      });
    const preview = async () => (await readFinance(p, independent, { caseID, day: scope })).day!;
    await statement([entries[1]]);
    await assert.rejects(
      readFinance(p, independent, { caseID, day: { ...scope, currency: "USD" } }),
      { status: 404 },
    );
    await assert.rejects(
      readFinance(p, independent, { caseID, day: { ...scope, merchantAccountID: 12 } }),
      { status: 404 },
    );
    const day = await preview();
    assert.equal(day.rows.length, 2);
    assert.ok(day.due.some((i) => i.gapMinor !== "0"));
    assert.equal((await readFinance(p, independent, q)).cash[0].huaCashMinor, "400");
    assert.equal(direct.cash[0].huaCashMinor, "0");
    assert.ok(day.rows[0].issues.includes("missing-evidence"));
    assert.equal(day.rows[1].unallocatedMinor, "200");
    assert.equal(day.rows[1].originalOffset, "+08:00");
    assert.notEqual(day.rows[0].bookingDay, day.rows[0].businessDate);
    const cmd = {
      ...base,
      ...scope,
      action: "reconcile",
      objectID: null,
      expectedRevision: 0,
      expectedActorID: independent.id,
      operationKey: randomUUID(),
      cutoffEventID: day.cutoffEventID,
      sourceDigest: day.sourceDigest,
    };
    const first = await a.send(cmd);
    assert.deepEqual(
      await readFinanceReceipt(p, { kind: "staff", user: independent }, cmd.operationKey),
      first,
    );
    await assert.rejects(a.send(await a.command(paid, a.part(0, 1, 1, 2))), { status: 409 });
    assert.equal((await readFinance(p, actor, q)).installments[0].reason, "review");
    await a.send(await a.command(other, a.part(1, 0, 1)));
    await statement(entries);
    await assert.rejects(a.send({ ...cmd, operationKey: randomUUID() }), { status: 409 });
    const next = await preview();
    const second = await a.send({
      ...cmd,
      operationKey: randomUUID(),
      cutoffEventID: next.cutoffEventID,
      sourceDigest: next.sourceDigest,
    });
    assert.equal(second.revision, 2);
    assert.equal((await readFinance(p, actor, q)).installments[0].reason, null);
    assert.deepEqual(await a.send(cmd), first);
    assert.equal((await preview()).previous?.revision, 2);
    await statement([
      entries[0],
      { ...entries[0], amountMinor: 300, status: "unknown" },
      { ...entries[1], status: "unknown" },
    ]);
    const errors = await preview();
    assert.ok(errors.rows[0].issues.includes("duplicate"));
    assert.ok(errors.rows[1].issues.includes("unknown"));
    assert.deepEqual(await metrics(), before);
    const { gateFixture } = await import("../helpers/finance-gate-fixture");
    const gate = await gateFixture(p, db);
    const g = gate.a;
    const checker = g.f.independent;
    const gateID = g.f.caseID;
    await g.grant(Number(checker.id), "reconcile", 3);
    await g.send(await g.command(await g.pay(30000, when), g.part(0, 0, 30000)));
    assert.equal((await gate.read()).payment, "verified");
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_statements(case_id,provider,channel,account,currency,business_day,entries)
      VALUES(${gateID},0,'fixture-bank',7,'CNY','2025-01-02','[]'::jsonb)`);
    });
    const previewGate = (await readFinance(p, checker, { caseID: gateID, day: scope })).day!;
    const gateReceipt = await g.send({
      ...cmd,
      caseID: gateID,
      expectedCaseRevision: await g.f.revision(),
      expectedActorID: checker.id,
      operationKey: randomUUID(),
      sourceDigest: previewGate.sourceDigest,
      cutoffEventID: previewGate.cutoffEventID,
    });
    assert.equal((await gate.read()).payment, "pending");
    console.log("PASS FIN04 missing bank evidence blocks previously eligible schedule");
    const { amendmentFixture } = await import("../helpers/finance-amendment-fixture");
    const amend = await amendmentFixture(p, db);
    const af = amend.a.f;
    const proposal = await amend.prepare();
    await proposal.approve();
    await proposal.send();
    await amend.a.grant(Number(af.independent.id), "reconcile", 3);
    const date = (
      await db.query(
        "SELECT to_char((command->>'occurredAt')::timestamptz AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD') AS day FROM finance_payments WHERE id=$1",
        [amend.payment.objectID],
      )
    ).rows[0].day;
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_statements(case_id,provider,channel,account,currency,business_day,entries)
 VALUES(${af.caseID},0,'fixture-bank',7,'CNY',${date}::date,'[]'::jsonb)`);
    });
    const report = (
      await readFinance(p, af.independent, {
        caseID: af.caseID,
        day: { ...scope, businessDate: date },
      })
    ).day!;
    await amend.a.send({
      ...cmd,
      caseID: af.caseID,
      businessDate: date,
      expectedCaseRevision: await af.revision(),
      expectedActorID: af.independent.id,
      operationKey: randomUUID(),
      sourceDigest: report.sourceDigest,
      cutoffEventID: report.cutoffEventID,
    });
    await assert.rejects(proposal.confirm(await proposal.command()), { status: 409 });
    assert.equal((await amend.balances()).source.version, 1);
    await db.query("ALTER TABLE finance_reconciliations DISABLE TRIGGER finance_append");
    try {
      await db.query("DELETE FROM finance_reconciliations WHERE event_id=$1", [
        gateReceipt.objectID,
      ]);
    } finally {
      await db.query("ALTER TABLE finance_reconciliations ENABLE TRIGGER finance_append");
    }
    await assert.rejects(gate.read(), { status: 503 });
    const late = await a.pay(1, "2025-01-02T16:15:00.000Z");
    await a.send(await a.command(late, a.part(2, 0, 1)));
    const updated = await preview();
    const record = (
      await db.query("SELECT command FROM finance_payments WHERE id=$1", [payment.objectID])
    ).rows[0].command;
    await financeCommand(p, actor, { ...record, operationKey: randomUUID(), reference: "?" });
    assert.ok(updated.cutoffEventID > errors.cutoffEventID);
    assert.ok(
      errors.rows.some(
        (r) =>
          r.statementMinor === "300" &&
          r.issues.includes("unknown") &&
          r.issues.includes("duplicate"),
      ),
    );
    console.log(
      "PASS FIN04/06 missing batch fails closed, held amendment blocked, duplicate and cross-day records retained",
    );
    assert.ok((await preview()).rows.some((r) => r.issues.includes("invalid-reference")));
    await revoke();
    await assert.rejects(a.send(cmd));
    await assert.rejects(preview());
    await db.query("ALTER TABLE finance_reconciliations DISABLE TRIGGER finance_append");
    try {
      await db.query(
        "UPDATE finance_reconciliations SET report='{\"rows\":[]}' WHERE event_id=$1",
        [second.objectID],
      );
    } finally {
      await db.query("ALTER TABLE finance_reconciliations ENABLE TRIGGER finance_append");
    }
    await assert.rejects(readFinance(p, actor, q), { status: 503 });
    console.log(
      "PASS FIN01/07/09 role boundaries, evidence audit, late posting, immutable replay and targeted freeze",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

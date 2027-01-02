import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import type { Payload } from "payload";
import type { CostEntry, CostScope } from "../../src/server/operating/cost";
import { financePreflight } from "../helpers/finance-preflight.mjs";

await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-operating-cost");

async function coveredFee(p: Payload, db: pg.Client) {
  const { recordCost, readCosts } = await import("../../src/server/operating/cost");
  assert.equal(typeof recordCost, "function");
  const { upgradeCost } = await import("../../src/server/operating/cost-schema");
  const { financeStorage } = await import("../../src/server/finance/storage");
  const { allocationFixture } = await import("../helpers/finance-allocate-fixture");
  await financeStorage(p, false, upgradeCost);
  await financeStorage(p, false, upgradeCost);
  const a = await allocationFixture(p, db);
  const { boss, actor, caseID, x } = a.f;
  const { team } = x.f;
  const ctx = { p, user: boss };
  const payment = await a.pay(100);
  const clientID = Number(
    (
      await db.query(
        `INSERT INTO crm_clients
 (reference,kind,display_name,language,team_id,owner_id,status,revision)
 VALUES($1,'company','Fictional','zh',$2,$3,'active',1) RETURNING id`,
        [randomUUID(), team.id, actor.id],
      )
    ).rows[0].id,
  );
  await db.query(
    `INSERT INTO crm_inquiry_links(client_id,inquiry_id,active,revision,linked_by_id,linked_at,reason)
 SELECT $1,inquiry_id,true,1,$2,now(),'test' FROM service_cases WHERE id=$3`,
    [clientID, boss.id, caseID],
  );
  const payerRef = String(
    (
      await db.query("SELECT command->>'payerRef' AS ref FROM finance_payments WHERE id=$1", [
        payment.objectID,
      ])
    ).rows[0].ref,
  );
  const anchor = { kind: "case" as const, caseID };
  const grant = async (kind: "record-expense" | "detail" | "correct-attribution") => {
    const version = Number(
      (
        await db.query(
          `INSERT INTO operating_access.grants(staff_id,team_id,case_id,client_id,payer_ref,action)
 VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
          [boss.id, team.id, caseID, clientID, payerRef, kind],
        )
      ).rows[0].id,
    );
    return { kind, version, caseID, clientID, payerRef };
  };
  const access = await grant("record-expense");
  const detail = await grant("detail");
  const report = (through?: number) => readCosts(ctx, detail, through);
  type Fact = CostEntry["fact"];
  const make = (
    event: number,
    category: Fact["category"],
    amountMinor: string | null,
    patch: Partial<Fact> = {},
  ): CostEntry => ({
    operationKey: randomUUID(),
    access,
    anchor,
    source: { sourceType: "expense-line", purpose: "cost", version: 1, event },
    expectedVersion: 0,
    reason: "record",
    evidenceRef: randomUUID(),
    fact: {
      lineRef: randomUUID(),
      occurredAt: "2026-12-29T18:00:00Z",
      bearer: "company",
      currency: "CNY",
      category,
      amountMinor,
      includes: [],
      model: null,
      timeID: null,
      ...patch,
    },
  });
  const register = async (v: CostEntry) => {
    const scope = "caseID" in v.access ? { caseID, clientID, payerRef } : v.anchor;
    await db.query(
      `INSERT INTO operating_cost.lines(team_id,source_event,line_ref,scope,fact,approved_by)
 VALUES($1,$2,$3,$4,$5,$6)`,
      [team.id, v.source.event, v.fact.lineRef, scope, v.fact, x.f.manager.id],
    );
    return v;
  };
  const submit = (v: CostEntry) => recordCost(ctx, v);
  const travel = await register(make(1, "transport", "3000"));
  const included = (v: CostEntry, amountMinor: string) => ({
    lineRef: v.fact.lineRef,
    amountMinor,
  });
  const supplier = await register(
    make(2, "supplier", "10000", { includes: [included(travel, "3000")] }),
  );
  const receipt = await submit(supplier);
  assert.deepEqual(await submit(supplier), receipt);
  await submit(travel);
  assert.deepEqual((await report()).direct, {});
  assert.equal((await report()).pending, 1);
  assert.equal((await report()).included.CNY, "3000");
  assert.equal((await report()).period.CNY, undefined);
  console.log("PASS coveredFee supplier includes transport, supplier awaits finance");
  await assert.rejects(submit({ ...supplier, operationKey: randomUUID() }), { status: 409 });
  await assert.rejects(submit({ ...travel, fact: { ...travel.fact, category: "third-party" } }), {
    status: 404,
  });
  await assert.rejects(submit({ ...travel, access: { ...access, payerRef: randomUUID() } }), {
    status: 404,
  });
  await assert.rejects(submit({ ...travel, access: detail }), { status: 403 });
  await assert.rejects(readCosts(ctx, access), { status: 403 });
  await assert.rejects(recordCost({ ...ctx, readOnly: true }, supplier), { status: 403 });
  await assert.rejects(recordCost({ ...ctx, user: actor }, supplier), { status: 403 });
  const other = await register(make(3, "supplier", "10000", { includes: [included(travel, "1")] }));
  await assert.rejects(submit(other), { status: 409 });
  const reverse = (v: CostEntry) =>
    submit({
      ...v,
      operationKey: randomUUID(),
      reason: "reverse",
      expectedVersion: 1,
      evidenceRef: randomUUID(),
    });
  const last = await reverse(supplier);
  assert.equal(last.resultVersion, 2);
  await assert.rejects(reverse(supplier), { status: 409 });
  assert.deepEqual((await report()).direct, { CNY: "3000" });
  assert.deepEqual((await report(last.eventID - 1)).direct, {});
  await submit(other);
  assert.equal((await report()).direct.CNY, "2999");
  await assert.rejects(db.query("DELETE FROM operating_cost.events"), { code: "42501" });
  console.log("PASS partial coverage, reversal, cutoff, scoped grants, immutable receipts");
  const model = (event: number, amount: string | null, status: "billed" | "free" | "missing") =>
    make(event, "model", amount, {
      model: { billingRef: randomUUID(), version: "fixture-v1", units: 200, status },
    });
  const first = await register(model(4, "25", "billed"));
  const attempt = await submit(first);
  assert.deepEqual(await submit(first), attempt);
  await assert.rejects(submit({ ...first, operationKey: randomUUID() }), { status: 409 });
  await submit(await register(model(5, "25", "billed")));
  await submit(await register(model(6, "0", "free")));
  const missing = await register(model(7, null, "missing"));
  const original = await submit(missing);
  const charges = await report();
  assert.equal(charges.direct.CNY, "3049");
  assert.equal(charges.free, 1);
  assert.equal(charges.missing, 1);
  assert.equal(charges.pending, 2);
  await assert.rejects(submit(model(8, "0", "billed")), { status: 400 });
  await assert.rejects(submit(make(8, "transport", "1000000001")), { status: 400 });
  const privateModel = { ...first.fact.model!, prompt: "forbidden" };
  await assert.rejects(submit({ ...first, fact: { ...first.fact, model: privateModel } }), {
    status: 400,
  });
  const duplicate = make(9, "model", "25", { model: first.fact.model });
  await assert.rejects(register(duplicate), { code: "23505" });
  console.log("PASS model replay, charged retry, free and missing bill, closed fields");
  const { recordTime } = await import("../../src/server/operating/time");
  const inquiryID = Number(
    (await db.query("SELECT inquiry_id FROM service_cases WHERE id=$1", [caseID])).rows[0]
      .inquiry_id,
  );
  const timeGrant = Number(
    (
      await db.query(
        `INSERT INTO operating_time.presales_grants(inquiry_id,staff_id,team_id)
 VALUES($1,$2,$3) RETURNING id`,
        [inquiryID, actor.id, team.id],
      )
    ).rows[0].id,
  );
  const minutes = await recordTime(
    { p, user: actor },
    {
      operationKey: randomUUID(),
      access: { inquiryID, version: timeGrant },
      source: { sourceType: "internal-time", event: 100, purpose: "labor", version: 1 },
      anchor: { kind: "inquiry", inquiryID },
      expectedVersion: 0,
      occurredAt: "2026-12-28T02:00:00Z",
      minutes: 10,
      role: "operations",
      stage: "presales",
      coordination: false,
      founder: false,
      rework: false,
      reason: "record",
      evidenceRef: randomUUID(),
    },
  );
  const handoff = await register(make(10, "handoff", null, { timeID: minutes.eventID }));
  await assert.rejects(submit(handoff), { status: 404 });
  const { linkInquiryTime } = await import("../../src/server/operating/time");
  const linked = await linkInquiryTime(ctx, await grant("correct-attribution"), {
    operationKey: randomUUID(),
    inquiryID,
    occurredAt: "2026-12-29T01:00:00Z",
    evidenceRef: randomUUID(),
  });
  const handoffReceipt = await submit(handoff);
  assert.equal((await report()).handoffs, 1);
  assert.deepEqual((await report()).direct, charges.direct);
  console.log("PASS handoff requires attributed minutes and never adds another labor charge");
  const month = { kind: "channel-period" as const, channel: "fixture", month: "2026-12" };
  const permit = async (kind: "record-expense" | "detail") => {
    const version = Number(
      (
        await db.query(
          `INSERT INTO operating_cost.period_grants(team_id,staff_id,channel,month,action)
 VALUES($1,$2,$3,$4,$5) RETURNING id`,
          [team.id, boss.id, month.channel, month.month, kind],
        )
      ).rows[0].id,
    );
    return { kind, version, channel: month.channel, month: month.month } satisfies CostScope;
  };
  const periodWrite = await permit("record-expense");
  const periodRead = await permit("detail");
  const period = (v: CostEntry) => register({ ...v, anchor: month, access: periodWrite });
  const commission = await period(make(11, "commission", "350"));
  await submit(commission);
  const campaign = await period(
    make(12, "channel", "1000", { includes: [included(commission, "350")] }),
  );
  await submit(campaign);
  await submit(await period(make(13, "fixed", "6000")));
  const totals = await readCosts(ctx, periodRead);
  assert.deepEqual(totals.acquisition, { CNY: "1000" });
  assert.deepEqual(totals.period, { CNY: "6000" });
  assert.deepEqual(totals.direct, {});
  assert.equal(totals.pending, 0);
  assert.equal(totals.included.CNY, "350");
  assert.deepEqual((await report()).acquisition, {});
  await assert.rejects(readCosts(ctx, { ...periodRead, channel: "another" }), { status: 404 });
  await db.query("INSERT INTO operating_cost.withdrawals(grant_id) VALUES($1)", [
    periodWrite.version,
  ]);
  await assert.rejects(submit(campaign), { status: 404 });
  const dollars = await register(make(14, "third-party", "80", { currency: "USD" }));
  await submit(dollars);
  const currencyConflict = await register(
    make(15, "supplier", "80", { includes: [included(dollars, "50")] }),
  );
  await assert.rejects(submit(currencyConflict), { status: 404 });
  await submit(await register(make(16, "transport", "200", { bearer: "customer" })));
  assert.deepEqual((await report()).direct, { CNY: "3049", USD: "80" });
  await assert.rejects(submit({ ...dollars, evidenceRef: randomUUID() }), { status: 409 });
  const timeVersion = Number(
    (
      await db.query(
        `INSERT INTO operating_access.grants(staff_id,team_id,case_id,client_id,payer_ref,action)
 VALUES($1,$2,$3,$4,$5,'record-time') RETURNING id`,
        [actor.id, team.id, caseID, clientID, payerRef],
      )
    ).rows[0].id,
  );
  await recordTime(
    { p, user: actor },
    {
      operationKey: randomUUID(),
      access: { ...access, kind: "record-time", version: timeVersion },
      source: { sourceType: "internal-time", event: 100, purpose: "labor", version: 1 },
      anchor: { kind: "inquiry", inquiryID },
      expectedVersion: 1,
      occurredAt: "2026-12-28T02:00:00Z",
      minutes: 0,
      role: "operations",
      stage: "presales",
      coordination: false,
      founder: false,
      rework: false,
      reason: "reverse",
      evidenceRef: randomUUID(),
    },
  );
  const current = await report();
  const old = await readCosts(ctx, detail, handoffReceipt.eventID, linked.eventID);
  await db.query("UPDATE staff SET active=false WHERE id=$1", [x.f.manager.id]);
  assert.deepEqual(await submit(first), attempt);
  assert.equal((await reverse(first)).resultVersion, 2);
  await assert.rejects(submit({ ...first, operationKey: randomUUID(), expectedVersion: 2 }), {
    status: 404,
  });
  await db.query("UPDATE staff SET active=true WHERE id=$1", [x.f.manager.id]);
  assert.equal(current.handoffs, 0);
  assert.equal(current.handoffGaps, 1);
  assert.equal(current.pending, 3);
  assert.equal(old.handoffs, 1);
  assert.equal(old.handoffGaps, 0);
  assert.equal((await readCosts(ctx, detail, handoffReceipt.eventID, minutes.eventID)).handoffs, 0);
  const bill = {
    ...missing,
    source: { ...missing.source, version: 2 },
    operationKey: randomUUID(),
    expectedVersion: 2,
    fact: {
      ...missing.fact,
      amountMinor: "45",
      model: { ...missing.fact.model!, status: "billed" as const },
    },
  };
  await reverse(missing);
  await assert.rejects(submit(bill), { status: 404 });
  const index = (
    await db.query("SELECT pg_get_indexdef('operating_cost.billing_event'::regclass) AS ddl")
  ).rows[0].ddl;
  await db.query("DROP INDEX operating_cost.billing_event");
  try {
    await assert.rejects(report(), { status: 503 });
  } finally {
    await db.query(index);
  }
  await db.query(
    `INSERT INTO operating_cost.bill_proofs(team_id,source_event,amount_minor,approved_by,evidence_ref)
   VALUES($1,$2,45,$3,$4)`,
    [team.id, missing.source.event, x.f.manager.id, randomUUID()],
  );
  await assert.rejects(submit({ ...bill, fact: { ...bill.fact, amountMinor: "46" } }), {
    status: 404,
  });
  const replacement = await submit(bill);
  assert.equal(replacement.resultVersion, 3);
  await assert.rejects(submit({ ...bill, operationKey: randomUUID() }), { status: 409 });
  assert.deepEqual(await submit(bill), replacement);
  assert.equal((await report()).missing, 0);
  assert.equal((await report()).direct.CNY, "3069");
  assert.equal((await report(original.eventID)).missing, 1);
  assert.equal((await report(original.eventID)).direct.CNY, "3049");
  console.log(
    "PASS former reviewer, separate time cutoff, model correction and billing protection",
  );
  await db.query("INSERT INTO operating_access.revocations(grant_id) VALUES($1)", [access.version]);
  await assert.rejects(submit(first), { status: 404 });
  console.log("PASS channel includes commission, period-only fixed expense, revoked replay denied");
}

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    await coveredFee(p, db);
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

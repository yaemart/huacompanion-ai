import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import type { Payload } from "payload";
import type { TimeEntry } from "../../src/server/operating/time";
import type { Action } from "../../src/server/operating/access";
import { financePreflight } from "../helpers/finance-preflight.mjs";

await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-operating-time");

async function minutesOnce(p: Payload, db: pg.Client) {
  const { recordTime, readLabor, linkInquiryTime } =
    await import("../../src/server/operating/time");
  assert.equal(typeof recordTime, "function");
  const { upgradeTime } = await import("../../src/server/operating/time-schema");
  const { financeStorage } = await import("../../src/server/finance/storage");
  const { supplierJourney } = await import("../helpers/finance-journey");
  const { supplierFixture } = await import("../helpers/finance-supplier-payable");
  await financeStorage(p, false, upgradeTime);
  await financeStorage(p, false, upgradeTime);
  const journey = await supplierJourney(p, db);
  const {
    x: { a },
  } = journey;
  const { admin, boss, actor, caseID, x } = a.f;
  const { team } = x.f;
  const ctx = { p, user: actor };
  const supervisor = { p, user: boss };
  const item = await supplierFixture(p, db, journey);
  const original = await item.item();
  const proof = original.record();
  await item.send(proof);
  const { itemKey, segmentKey } = proof;
  const inquiryID = Number(
    (await db.query("SELECT inquiry_id FROM service_cases WHERE id=$1", [caseID])).rows[0]
      .inquiry_id,
  );
  const lost = await p.create({
    collection: "inquiries",
    req: { user: { ...admin, collection: "staff" } },
    data: {
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      name: "Fictional",
      email: "fictional@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "new",
    },
  });
  await p.update({
    collection: "inquiries",
    user: admin,
    id: lost.id,
    data: { team: team.id, owner: Number(actor.id) },
  });
  const presales = async (inquiryID: number) => {
    const { rows } = await db.query(
      `INSERT INTO operating_time.presales_grants(inquiry_id,staff_id,team_id)
    VALUES($1,$2,$3) RETURNING id`,
      [inquiryID, actor.id, team.id],
    );
    return { inquiryID, version: Number(rows[0].id) };
  };
  const rate = async (version: number, from: string, until: string | null, price: number) => {
    await db.query(
      `INSERT INTO operating_time.rates(team_id,staff_id,role,version,valid_from,valid_until,
    currency,numerator,denominator,rounding,approved_by,grouping)
    VALUES($1,$2,'operations',$3,$4,$5,'CNY',$6,1,'half-up',$7,'day-segment')`,
      [team.id, actor.id, version, from, until, price, boss.id],
    );
  };
  await rate(1, "2026-12-01T00:00:00+08:00", "2026-12-31T00:00:00+08:00", 25);
  await rate(2, "2026-12-31T00:00:00+08:00", null, 30);
  function lead(
    access: { inquiryID: number; version: number },
    event: number,
    minutes: number,
    occurredAt: string,
  ): TimeEntry {
    return {
      operationKey: randomUUID(),
      access,
      source: { sourceType: "internal-time", event, purpose: "labor", version: 1 },
      anchor: { kind: "inquiry", inquiryID: access.inquiryID },
      expectedVersion: 0,
      occurredAt,
      minutes,
      role: "operations",
      stage: "presales",
      coordination: false,
      founder: false,
      rework: false,
      reason: "record",
      evidenceRef: randomUUID(),
    };
  }
  const idle = lead(await presales(lost.id), 1, 20, "2026-12-30T08:00:00+08:00");
  const idleReceipt = await recordTime(ctx, idle);
  assert.deepEqual(await recordTime(ctx, idle), idleReceipt);
  const sales = lead(await presales(inquiryID), 2, 15, "2026-12-30T09:00:00+08:00");
  const beforeConversion = await recordTime(ctx, sales);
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
   VALUES($1,$2,true,1,$3,now(),'test')`,
    [clientID, inquiryID, boss.id],
  );
  const payerRef = String(
    (
      await db.query(
        "SELECT command->>'payerRef' ref FROM finance_payments WHERE case_id=$1 ORDER BY id LIMIT 1",
        [caseID],
      )
    ).rows[0].ref,
  );
  const permission = async (staff: number | string, kind: Action["kind"]): Promise<Action> => {
    const { rows } = await db.query(
      `INSERT INTO operating_access.grants(staff_id,team_id,case_id,client_id,payer_ref,action)
    VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
      [staff, team.id, caseID, clientID, payerRef, kind],
    );
    return { caseID, clientID, payerRef, kind, version: Number(rows[0].id) };
  };
  const write = await permission(actor.id, "record-time");
  const read = await permission(boss.id, "detail");
  const report = (through?: number) => readLabor(supervisor, read, through);
  assert.equal((await report()).minutes, 0);
  const link = await permission(boss.id, "correct-attribution");
  const request = { operationKey: randomUUID(), inquiryID, evidenceRef: randomUUID() };
  await assert.rejects(linkInquiryTime(supervisor, read, request), { status: 403 });
  await assert.rejects(linkInquiryTime(supervisor, link, { ...request, inquiryID: lost.id }), {
    status: 404,
  });
  const linked = await linkInquiryTime(supervisor, link, request);
  assert.deepEqual(await linkInquiryTime(supervisor, link, request), linked);
  await assert.rejects(
    linkInquiryTime(supervisor, link, { ...request, operationKey: randomUUID() }),
    { status: 409 },
  );
  assert.equal((await report(beforeConversion.eventID)).minutes, 0);
  assert.equal((await report(linked.eventID)).minutes, 15);
  await db.query(
    `INSERT INTO operating_time.segments(segment_key,item_id,case_id,team_id,client_id,payer_ref,budget_minutes)
   VALUES($1,$2,$3,$4,$5,$6,40)`,
    [segmentKey, original.itemID, caseID, team.id, clientID, payerRef],
  );
  assert.equal((await report()).minutes, 15);
  const onsite: TimeEntry = {
    ...sales,
    operationKey: randomUUID(),
    access: write,
    source: { ...sales.source, event: 3 },
    anchor: { kind: "segment", caseID, itemKey, segmentKey },
    stage: "onsite",
    minutes: 45,
    occurredAt: "2026-12-30T15:45:00Z",
    coordination: true,
    founder: true,
    rework: true,
    evidenceRef: randomUUID(),
  };
  const saved = await recordTime(ctx, onsite);
  assert.deepEqual(await recordTime(ctx, onsite), saved);
  const first = await report();
  assert.equal(first.minutes, 60);
  assert.equal(first.coordination, 45);
  assert.equal(first.founder, 45);
  assert.equal(first.rework, 45);
  assert.deepEqual(first.costs, { CNY: "1650" });
  assert.equal(first.gaps, 0);
  assert.deepEqual(first.segments, [{ segmentKey, minutes: 45, budget: 40, variance: 5 }]);
  const slices = (
    await db.query(
      "SELECT day::text,minutes,rate_version FROM operating_time.slices WHERE event_id=$1 ORDER BY day",
      [saved.eventID],
    )
  ).rows;
  assert.deepEqual(slices, [
    { day: "2026-12-30", minutes: 15, rate_version: 1 },
    { day: "2026-12-31", minutes: 30, rate_version: 2 },
  ]);
  assert.equal(
    (
      await db.query("SELECT minutes FROM operating_time.entries WHERE id=$1", [
        idleReceipt.eventID,
      ])
    ).rows[0].minutes,
    20,
  );
  console.log(
    "PASS minutesOnce lost 20, converted 15 plus onsite 45, supplier 60+120 excluded, day split and budget",
  );
  const submit = (patch: Partial<TimeEntry>) =>
    recordTime(ctx, { ...onsite, operationKey: randomUUID(), ...patch });
  await assert.rejects(recordTime(ctx, { ...onsite, minutes: 46 }), { status: 409 });
  await assert.rejects(submit({}), { status: 409 });
  await assert.rejects(submit({ source: sales.source }), { status: 409 });
  await assert.rejects(submit({ source: { ...onsite.source, event: 4 } }), { status: 409 });
  await assert.rejects(submit({ access: read }), { status: 403 });
  await assert.rejects(readLabor(ctx, write), { status: 403 });
  await assert.rejects(submit({ access: { ...write, payerRef: randomUUID() } }), { status: 404 });
  await assert.rejects(
    submit({ anchor: { kind: "segment", caseID, itemKey, segmentKey: randomUUID() } }),
    { status: 404 },
  );
  const corrected = await submit({ minutes: 40, reason: "correct", expectedVersion: 1 });
  assert.equal(corrected.resultVersion, 2);
  assert.equal((await report()).minutes, 55);
  assert.deepEqual(await report(saved.eventID), first);
  assert.deepEqual(await recordTime(ctx, onsite), saved);
  await assert.rejects(submit({ reason: "correct", expectedVersion: 1 }), { status: 409 });
  await rate(3, "2026-12-31T00:00:00+08:00", null, 90);
  assert.deepEqual(await report(saved.eventID), first);
  const extra = { ...onsite.source, event: 5 };
  await submit({
    source: extra,
    stage: "aftercare",
    occurredAt: "2026-12-31T11:00:00+08:00",
    minutes: 10,
  });
  assert.equal((await report()).gaps, 10);
  await submit({
    source: extra,
    stage: "aftercare",
    occurredAt: "2026-12-31T11:00:00+08:00",
    minutes: 0,
    expectedVersion: 1,
    reason: "reverse",
  });
  assert.equal((await report()).minutes, 55);
  assert.equal((await report()).gaps, 0);
  const unknown = await submit({
    source: { ...onsite.source, event: 6 },
    stage: "preparation",
    minutes: 8,
    occurredAt: "2026-11-30T08:00:00+08:00",
  });
  assert.equal((await report()).gaps, 8);
  await rate(4, "2026-11-30T00:00:00+08:00", "2026-12-01T00:00:00+08:00", 15);
  assert.equal((await report(unknown.eventID)).gaps, 8);
  await assert.rejects(submit({ minutes: 0 }), { status: 400 });
  await assert.rejects(submit({ occurredAt: "2026-12-31T08:01:15+08:00" }), { status: 400 });
  await assert.rejects(submit({ source: { ...onsite.source, sourceType: "delivery-work" } }), {
    status: 400,
  });
  await assert.rejects(submit({ role: "admin" }), { status: 404 });
  await assert.rejects(db.query("UPDATE operating_time.rates SET numerator=1"), { code: "42501" });
  await assert.rejects(db.query("DELETE FROM operating_time.entries"), { code: "42501" });
  await db.query("INSERT INTO operating_time.withdrawals(grant_id) VALUES($1)", [
    idle.access.version,
  ]);
  await assert.rejects(recordTime(ctx, idle), { status: 404 });
  await db.query("INSERT INTO operating_access.revocations(grant_id) VALUES($1)", [write.version]);
  await assert.rejects(recordTime(ctx, onsite), { status: 404 });
  console.log(
    "PASS corrections, old cutoff, missing or overlapping rates, reversal, replay and revocation",
  );
}
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    await minutesOnce(p, db);
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

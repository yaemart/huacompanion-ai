import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { at, releaseFixture, type resourceFixture } from "./delivery-resource-fixture";
import { readCaseProgress, closeCase } from "../../src/server/delivery/case-progress";
import {
  registerCapacity,
  reserveResources,
  confirmArrangement,
  startItem,
  releaseResources,
} from "../../src/server/delivery/resources";
import { recordWork } from "../../src/server/delivery/execution";
import { changeDecisionGrant } from "../../src/server/delivery/decision-grants";
import { decideDelivery } from "../../src/server/delivery/decisions";
import {
  customerDeliveryWorkspace,
  confirmAmendment,
  sendAmendment,
} from "../../src/server/delivery/amendment-confirm";
import { draftAmendment, readAmendment } from "../../src/server/delivery/amendments";
import { submitAmendment, reviewAmendment } from "../../src/server/delivery/amendment-review";
import { confirmQuoteV3 } from "../../src/server/customer/quote-v3-confirm";
import { itemizeConfirmedQuote } from "../../src/server/delivery/itemize";
import { reportingRead } from "../../src/server/reporting/service";
import { databaseFingerprints } from "./database-fingerprints";
import { previewDeliveryUpgrade } from "../../src/server/delivery/upgrade-preview";

type Fixture = Awaited<ReturnType<typeof resourceFixture>>;
type Binding = { itemID: number; lineId: string };
export async function exerciseMixedDelivery(p: Payload, db: pg.Client, x: Fixture) {
  const { f, manager, source, principal } = x;
  const { caseID } = source;
  const publicRead = () => customerDeliveryWorkspace(p, principal, caseID);
  const progress = () => readCaseProgress(p, manager, caseID);
  const reporting = async () =>
    (await reportingRead(p, f.operator, { category: "business" })).summary.funnel;
  const initial = await progress();
  const [vendor, material, car] = initial.items;
  assert.deepEqual(
    initial.items.map((i) => i.lineId),
    x.lines.map((l) => l.lineId),
  );
  assert.deepEqual(
    initial.items.map((i) => i.total),
    [600, 2, 2],
  );
  assert.equal((await previewDeliveryUpgrade(p, f.actor, 50)).counts.itemized, 1);
  const funnel = await reporting();
  assert.equal(funnel.won, 1);
  const old = (await databaseFingerprints(db)).filter((r) =>
    /^service_(quote|case|event)/.test(r.table),
  );
  const original = await itemizeConfirmedQuote(p, f.actor, x.itemization);
  await changeDecisionGrant(p, manager, {
    protocol: "delivery-decision-grant-v1",
    action: "grant",
    expectedActorID: f.manager.id,
    operationKey: randomUUID(),
    caseID,
    customerID: x.customer.account.id,
    expectedRevision: 0,
    expectedViewRevision: 1,
    basis: "self",
    evidence: "PRIVATE fictional identity",
    validUntil: f.at(24),
  });
  await db.query(
    "CREATE TABLE fixture_delivery_clearance(id serial PRIMARY KEY,item_id integer NOT NULL,body text NOT NULL,signature text NOT NULL)",
  );
  const bind = ({ itemID, lineId }: Binding) => ({ itemID, lineId });
  const command = (i: Binding, revision: number) => ({
    ...x.command(revision, f.operator),
    ...bind(i),
  });
  const schedule = async (i: Binding, start: number, staff?: typeof f.operator) => {
    await registerCapacity(p, manager, {
      ...x.capacity(),
      ...(staff ? { subjectType: "staff", subjectID: staff.id } : {}),
    });
    await reserveResources(p, manager, { ...x.reserve(start, start + 3600000), ...bind(i) });
    await releaseFixture(p, db, { ...x, ...bind(i) }, "verified", f.at(26));
    await confirmArrangement(p, manager, {
      ...x.confirm(2),
      ...bind(i),
      ...(staff
        ? { executor: staff.name }
        : { source: "written-provider", executor: "Supplier interpreter" }),
    });
  };
  const wait = async (start: number) =>
    db.query(
      "SELECT pg_sleep(GREATEST(0,extract(epoch FROM $1::timestamptz-clock_timestamp())+0.05))",
      [at(start)],
    );
  const work = (i: Binding, amount: number, complete: boolean) =>
    recordWork(p, f.actor, {
      ...command(i, 4),
      protocol: "delivery-execution-v1",
      amount,
      unit: i === material ? "action" : "minute",
      complete,
      performedAt: at(Date.now()),
      actionTaken: "PRIVATE delivery",
      evidence: "PRIVATE proof",
      summary: "Work performed",
      goal: "achieved",
    });
  const start = Math.max(x.windowStart, Date.now() + 10000);
  await schedule(vendor, start);
  await schedule(material, start, f.operator);
  assert.equal((await publicRead()).stage, "scheduled");
  await wait(start);
  for (const i of [vendor, material]) await startItem(p, f.actor, command(i, 3));
  await work(vendor, 180, false);
  await releaseResources(p, manager, {
    ...x.command(5),
    reason: "Provider cancelled remaining work",
  });
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int n FROM delivery_resource_usage WHERE item_id=$1 AND ends_at>clock_timestamp()",
        [vendor.itemID],
      )
    ).rows[0].n,
    0,
  );
  const paused = await progress();
  assert.deepEqual(
    paused.items.map((i) => i.status),
    ["paused", "in-progress", "pending"],
  );
  assert.equal(paused.items[0].remaining, 420);
  assert.equal((await publicRead()).stage, "in-service");
  console.log(
    "PASS DLV01/03/04/05 mixed contract, provider released after 180 min, sibling active, third item pending",
  );

  const oldLine = x.body.quote.lines[0];
  await f.retirePrice({ id: oldLine.priceID, revision: 3 });
  const price = await f.createPrice({ unit: "per-hour", baseMinor: 12000 });
  const common = {
    protocol: "delivery-amendment-v1",
    ...source,
    previousFingerprint: source.contractFingerprint,
    expectedActorID: f.operator.id,
  };
  const replaceStart = Date.now() + 30000;
  const replacement = structuredClone(oldLine);
  replacement.clientLineKey = randomUUID();
  replacement.quantity = 7;
  replacement.priceID = price.id;
  replacement.fulfillment = "direct";
  replacement.capabilityID = f.alternative.id;
  replacement.responsibility.execution = {
    kind: "staff",
    id: f.other.id,
    duty: "Remaining interpretation",
    basisRef: "PRIVATE replacement",
  };
  replacement.serviceWindow.startsAt = at(replaceStart);
  const draft = (line: typeof replacement) =>
    draftAmendment(p, f.actor, {
      ...common,
      operationKey: randomUUID(),
      action: "draft",
      reason: "PRIVATE supplier cancelled",
      quote: { ...x.body.quote, lines: [line] },
      mapping: paused.items.map((i) => ({
        ...bind(i),
        expectedItemRevision: i.revision,
        expectedDecisionRevision: i.decisionRevision,
        ...(i.itemID === vendor.itemID
          ? { action: "replace", clientLineKey: line.clientLineKey }
          : { action: "keep" }),
      })),
    });
  await assert.rejects(draft({ ...replacement, quantity: 10 }), { status: 409 });
  await assert.rejects(
    draft({ ...replacement, serviceWindow: { ...replacement.serviceWindow, startsAt: f.at(-1) } }),
    { status: 400 },
  );
  const send = async () => {
    const a = await draft(replacement);
    const target = { ...common, amendmentID: a.amendmentID, fingerprint: a.fingerprint };
    await submitAmendment(p, f.actor, {
      ...target,
      action: "submit",
      expectedRevision: 1,
      operationKey: randomUUID(),
    });
    const info = await readAmendment(p, manager, caseID, a.amendmentID);
    await reviewAmendment(p, manager, {
      ...target,
      action: "review",
      expectedRevision: 2,
      expectedActorID: f.manager.id,
      decision: "approved",
      selfReview: false,
      reason: "PRIVATE review",
      confirmations: info.review!.required,
      operationKey: randomUUID(),
    });
    await sendAmendment(p, f.actor, {
      ...target,
      action: "send",
      expectedRevision: 3,
      operationKey: randomUUID(),
    });
    const [offer] = (await publicRead()).amendments;
    assert.equal(offer.canConfirm, true);
    assert.deepEqual(offer.target.dispositions, [
      { itemID: vendor.itemID, acceptCompleted: 180, cancelRemaining: 420 },
    ]);
    assert.equal(offer.deltaMinor, 7 * (12000 - x.lines[0].unitMinor));
    return { ...offer.target, explicit: true, operationKey: randomUUID() };
  };
  const declined = await send();
  await confirmAmendment(p, principal, { ...declined, action: "decline" });
  assert.equal((await progress()).effectiveFingerprint, source.contractFingerprint);
  const unchanged = (await publicRead()).items[0];
  assert.equal(unchanged.remaining, 420);
  assert.equal(unchanged.aftercare.name, x.lines[0].responsibilitySnapshot.aftercare.name);
  const change = { ...(await send()), action: "confirm" };
  await work(material, 2, true);
  await assert.rejects(confirmAmendment(p, principal, { ...change, explicit: false }), {
    status: 400,
  });
  const receipt = await confirmAmendment(p, principal, change);
  assert.equal(receipt.status, "confirmed");
  const applied = await publicRead();
  assert.deepEqual(
    applied.items.map((i) => i.status),
    ["cancelled", "delivered", "pending", "pending"],
  );
  assert.equal(applied.agreement.retained[0].retainedMinor, 3 * x.lines[0].unitMinor);
  assert.equal(applied.agreement.totalMinor, applied.amendments[0].totalMinor);
  const substitute = (await progress()).items[3];
  assert.notEqual(substitute.lineId, vendor.lineId);
  assert.equal(substitute.total, 420);
  await assert.rejects(startItem(p, f.actor, command(vendor, 6)), { status: 409 });
  console.log(
    "PASS DLV05/06 declined offer preserves old balance, signed replacement only for remaining 7h, sibling completed during review",
  );
  const booking = Math.max(replaceStart, Date.now() + 6000);
  await schedule(substitute, booking, f.other);
  await wait(booking);
  await startItem(p, f.actor, command(substitute, 3));
  await work(substitute, 420, true);
  const decisions = [];
  for (const i of [material, car, substitute]) {
    const item = (await publicRead()).items.find((t) => t.target.itemID === i.itemID)!;
    const cmd = {
      ...item.target,
      protocol: "delivery-decision-v1",
      explicit: true,
      operationKey: randomUUID(),
      ...(i === car
        ? {
            choice: "cancel",
            reason: "PRIVATE no longer needed",
            acceptCompleted: 0,
            cancelRemaining: 2,
          }
        : { choice: "accept" }),
    };
    const result = await decideDelivery(p, principal, cmd);
    decisions.push({ cmd, result });
  }
  const closing = {
    ...source,
    protocol: "delivery-close-v1",
    expectedActorID: f.manager.id,
    operationKey: randomUUID(),
    progressDigest: (await progress()).progressDigest,
    aftercare: "PRIVATE aftercare",
  };
  await assert.rejects(closeCase(p, f.actor, { ...closing, expectedActorID: f.operator.id }), {
    status: 403,
  });
  const closed = await closeCase(p, manager, closing);
  assert.equal(closed.stage, "completed");
  const view = await publicRead();
  assert.equal(view.stage, "completed");
  assert.deepEqual(
    view.items.map((i) => i.done),
    [180, 2, 0, 420],
  );
  assert.equal(view.canDecide, false);
  assert.doesNotMatch(JSON.stringify(view), /PRIVATE|signature|internalCost|grantID|basisRef/);
  assert.deepEqual(await reporting(), funnel);
  assert.deepEqual(await databaseFingerprints(db, old), old);
  const before = await databaseFingerprints(db);
  assert.equal((await confirmQuoteV3(p, principal, x.confirmation)).duplicate, true);
  assert.deepEqual(await itemizeConfirmedQuote(p, f.actor, x.itemization), original);
  assert.deepEqual(await confirmAmendment(p, principal, change), receipt);
  assert.deepEqual(await closeCase(p, manager, closing), closed);
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS DLV07/09/10 authorized mixed closure, original contracts, B15 funnel and receipt replays unchanged",
  );
  return {
    caseID,
    token: x.customer.token,
    confirmation: x.confirmation,
    change,
    receipt,
    decisions,
    view,
  };
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Payload } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { gateFixture } from "./finance-gate-fixture";
import { refundHistory } from "./finance-outflow-read";
import { customerOverview } from "../../src/server/finance/customer-overview";
import { financeCommand, previewRefund, refundCommand } from "../../src/server/finance/commands";
import { financeStorage } from "../../src/server/finance/storage";
import { recordWork, pauseItem } from "../../src/server/delivery/execution";
import { decisionSeal } from "../../src/server/delivery/decision-transaction";
import { changeDecisionGrant } from "../../src/server/delivery/decision-grants";
import { decideDelivery } from "../../src/server/delivery/decisions";
import { parseOutflow } from "../../src/lib/finance/outflow-protocol";
import { digestOutflow } from "../../src/lib/finance/digest";

export async function partialRefund(p: Payload, db: pg.Client) {
  const x = await gateFixture(p, db);
  const { a } = x;
  const { actor, independent, boss, caseID, body, principal, denied } = a.f;
  const { at } = a.f.x.f;
  const expectedCustomerID = body.expectedCustomerID;
  const customer = { kind: "customer" as const, customer: principal };
  const staff = { kind: "staff" as const, user: independent };
  const booking = await x.book();
  const original = await a.command(await a.pay(100000), a.part(0, 0, 30000), a.part(0, 1, 70000));
  await a.send(original);
  const history = await refundHistory(p, a, original);
  await financeStorage(p, false, async ({ query }) => {
    await query(sql`INSERT INTO finance_payer_proofs(payment_key,root_id,payment_id,payer_ref,evidence_event,customer_id)
 SELECT ${history.paymentKey},r.id,r.payment_id,(p.command->>'payerRef')::uuid,v.event_id,${expectedCustomerID}
 FROM finance_payment_roots r JOIN finance_payments p ON p.id=r.payment_id
 JOIN finance_payment_reviews v ON v.payment_id=p.id AND v.verified WHERE r.payment_id=${original.objectID}`);
  });
  await a.grant(Number(independent.id), "propose-refund", 3);
  for (const [grantRevision, capability] of [
    "view-funds",
    "request-refund",
    "agree-refund",
  ].entries()) {
    await financeCommand(p, boss, {
      protocol: "finance-v1",
      action: "grant-customer",
      operationKey: randomUUID(),
      expectedActorID: boss.id,
      caseID,
      expectedCaseRevision: await a.f.revision(),
      targetCustomerID: expectedCustomerID,
      grantRevision,
      capability,
      startsAt: at(-1),
      expiresAt: at(3),
    });
  }
  await booking.wait();
  await x.start();
  const work = (revision: number) =>
    recordWork(p, actor, {
      ...x.execution(revision),
      unit: "minute",
      amount: 30,
      performedAt: new Date().toISOString(),
      goal: "unknown",
      summary: "Partial delivery",
      complete: false,
      actionTaken: "Fictional work",
      evidence: "Private work report",
    });
  await work(4);
  const { aftercareKey, aftercareRevision, refundTermsVersion, basisDigest, entries } =
    history.approval;
  const common = async (revision: number) => ({
    ...history.base,
    expectedCaseRevision: await a.f.revision(),
    aftercareKey,
    aftercareRevision,
    refundTermsVersion,
    basisDigest,
    entries: entries.map((e) => ({ ...e, itemKey: e.lineId, itemRevision: revision })),
  });
  const request = {
    ...(await common(5)),
    operationKey: randomUUID(),
    expectedCustomerID,
    action: "request-refund",
    reason: "Partial",
    objectID: null,
    expectedRevision: 0,
  };
  request.basisDigest = await previewRefund(p, customer, request);
  await refundCommand(p, customer, request);
  const current = async () =>
    (await customerOverview(p, principal, caseID, expectedCustomerID)).refunds![0];
  const objectID = (await current()).objectID;
  const offer = async (revision: number, version: number) => {
    const cmd = {
      ...(await common(revision)),
      action: "propose-refund",
      expectedActorID: independent.id,
      objectID,
      expectedRevision: version,
      planVersion: version,
      expiresAt: at(1),
      operationKey: randomUUID(),
    };
    cmd.basisDigest = await previewRefund(p, staff, cmd);
    const assessment = {
      reason: "partial",
      communication: "Private assessment",
      pending: null,
      items: [
        {
          origin: x.base.lineId,
          retainedMinor: 500,
          refundableFeeMinor: 0,
          nonRefundableFeeMinor: 0,
          evidenceRef: randomUUID(),
        },
      ],
    };
    const signature = decisionSeal(p, "refund-assessment-v1", [
      digestOutflow(parseOutflow(cmd)),
      assessment,
    ]);
    await refundCommand(p, staff, cmd, { assessment, signature });
    return {
      ...(await common(revision)),
      expectedCustomerID,
      action: "agree-refund",
      operationKey: randomUUID(),
      basisDigest: cmd.basisDigest,
      objectID,
      expectedRevision: version + 1,
      agree: true,
      planVersion: version,
      planDigest: (await current()).planDigest,
      expiresAt: cmd.expiresAt,
    };
  };
  const before = await offer(5, 1);
  assert.equal((await current()).lines[0].done, 30);
  await work(5);
  await denied(() => refundCommand(p, customer, before));
  assert.equal((await current()).status, "changed");
  await pauseItem(p, actor, { ...x.execution(6), reason: "Check work" });
  const { manager } = a.f.x;
  await changeDecisionGrant(p, manager, {
    protocol: "delivery-decision-grant-v1",
    action: "grant",
    caseID,
    customerID: expectedCustomerID,
    expectedActorID: manager.id,
    operationKey: randomUUID(),
    expectedRevision: 0,
    expectedViewRevision: 1,
    basis: "self",
    evidence: "Verified fictional case holder",
    validUntil: at(3),
  });
  const target = (await x.customer()).items[0].target;
  await decideDelivery(p, principal, {
    ...target,
    protocol: "delivery-decision-v1",
    operationKey: randomUUID(),
    choice: "dispute",
    explicit: true,
    reason: "Review partial work",
  });
  const disputed = await offer(7, 2);
  const view = await current();
  assert.equal(view.lines[0].done, 60);
  assert.equal(view.lines[0].disputed, true);
  assert.equal(view.status, "pending");
  await denied(() => refundCommand(p, customer, disputed));
  console.log("PASS refund live partial work changed from 30 to 60, signed dispute blocks consent");
}

export async function retainedSupplement(p: Payload, db: pg.Client) {
  const { amendmentFixture } = await import("./finance-amendment-fixture");
  const cut = await amendmentFixture(p, db, 180, false, 10000);
  const removal = await cut.prepare(true);
  await removal.approve();
  await removal.send();
  await removal.confirm(await removal.command());
  const { a, itemID } = cut;
  const { actor, body } = a.f;
  const {
    source,
    installments: [pos],
  } = await cut.balances();
  assert.equal(pos.topUp, 20000n);
  const cash = await a.pay(20000);
  const original = {
    ...(await a.command(cash, a.part(0, 0, 20000, pos.lineRevision, pos.installmentRevision))),
    termsDigest: source.digest,
    termsVersion: source.version,
    effectiveFingerprint: source.plan.effectiveFingerprint,
  };
  await a.send(original);
  const history = await refundHistory(p, a, original);
  await financeStorage(p, false, async ({ query }) => {
    await query(sql`INSERT INTO finance_payer_proofs(payment_key,root_id,payment_id,payer_ref,evidence_event,customer_id)
 SELECT ${history.paymentKey},r.id,r.payment_id,(p.command->>'payerRef')::uuid,v.event_id,${body.expectedCustomerID}
 FROM finance_payment_roots r JOIN finance_payments p ON p.id=r.payment_id
 JOIN finance_payment_reviews v ON v.payment_id=p.id AND v.verified WHERE r.payment_id=${original.objectID}`);
  });
  const state = await cut.balances();
  const current = state.installments[0];
  const paid = state.payments.find((c) => c.id === cash.objectID)!;
  assert.equal(current.retained, 30000n);
  await a.grant(Number(actor.id), "request-refund-for-case", 1);
  const { aftercareKey, aftercareRevision, refundTermsVersion, basisDigest, entries } =
    history.approval;
  const entry = entries[0];
  const revision = (
    await db.query("SELECT max(revision) r FROM delivery_arrangements WHERE item_id=$1", [itemID])
  ).rows[0].r;
  const cmd = {
    ...history.base,
    expectedCaseRevision: await a.f.revision(),
    aftercareKey,
    aftercareRevision,
    refundTermsVersion,
    basisDigest,
    entries: [
      {
        ...entry,
        itemKey: entry.lineId,
        itemRevision: revision ?? 1,
        lineRevision: current.lineRevision,
        installmentRevision: current.installmentRevision,
        allocationRevision: paid.details.get(entry.allocationKey)!.revision,
        balanceRevision: paid.revision,
        amountMinor: 20000,
      },
    ],
    action: "request-refund-for-case",
    operationKey: randomUUID(),
    expectedActorID: actor.id,
    reason: "Retained top-up",
    objectID: null,
    expectedRevision: 0,
  };
  await assert.rejects(previewRefund(p, { kind: "staff", user: actor }, cmd), { status: 409 });
  console.log(
    "PASS refund signed 300 retained, 100 at amendment plus 200 top-up cannot be refunded",
  );
}

export async function splitRefund(p: Payload, db: pg.Client) {
  const { accessFixture } = await import("./finance-outflow-access");
  const { a, base, customerGrant, customer, fresh, expectedCustomerID } = await accessFixture(
    p,
    db,
  );
  const { caseID, principal } = a.f;
  await customerGrant("view-funds", 0);
  await customerGrant("request-refund", 1);
  const original = await a.command(
    await a.pay(90),
    a.part(0, 1, 30, 2, 1),
    a.part(1, 0, 30),
    a.part(0, 1, 30, 2, 1),
  );
  await a.send(original);
  const paymentKey = randomUUID();
  await financeStorage(p, false, async ({ query }) => {
    await query(sql`INSERT INTO finance_payer_proofs(payment_key,root_id,payment_id,payer_ref,evidence_event,customer_id)
 SELECT ${paymentKey},r.id,r.payment_id,(p.command->>'payerRef')::uuid,v.event_id,${expectedCustomerID}
 FROM finance_payment_roots r JOIN finance_payments p ON p.id=r.payment_id
 JOIN finance_payment_reviews v ON v.payment_id=p.id AND v.verified WHERE r.payment_id=${original.objectID}`);
  });
  const entries = original.entries.map((e) => ({
    ...fresh.entries[0],
    paymentKey,
    allocationKey: e.sourceDetailID,
    lineId: e.lineId,
    sourceVersion: e.sourceVersion,
    installmentID: e.installmentID,
    lineRevision: e.lineRevision + 1,
    installmentRevision: e.installmentRevision + 1,
  }));
  const request = {
    ...base,
    ...fresh,
    entries,
    action: "request-refund",
    operationKey: randomUUID(),
    expectedCustomerID,
  };
  request.basisDigest = await previewRefund(p, customer, request);
  await refundCommand(p, customer, request);
  const view = (await customerOverview(p, principal, caseID, expectedCustomerID)).refunds![0];
  assert.deepEqual(
    view.lines.map((l) => l.lineId),
    [entries[0].lineId, entries[1].lineId],
  );
  assert.deepEqual(
    view.destinations.map((d) => d.lineIndex),
    [0, 1, 0],
  );
  assert.deepEqual(
    view.lines.map((l) => l.requestedMinor),
    ["60", "30"],
  );
  assert.ok(!JSON.stringify(view).includes(paymentKey));
  console.log("PASS refund public lines map interleaved equal payments to the correct service");
}

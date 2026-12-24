import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Payload } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { allocationFixture } from "./finance-allocate-fixture";
import { refundHistory } from "./finance-outflow-read";
import { financeCommand, previewRefund, refundCommand } from "../../src/server/finance/commands";
import { financeStorage } from "../../src/server/finance/storage";
import { signedOutflows } from "../../src/server/finance/outflow-history";
import { refundRecord } from "../../src/server/finance/refund-plan";
import { readBalances } from "../../src/server/finance/balances";
import { customerOverview } from "../../src/server/finance/customer-overview";
import { decisionSeal } from "../../src/server/delivery/decision-transaction";
import { parseOutflow } from "../../src/lib/finance/outflow-protocol";
import { digestOutflow } from "../../src/lib/finance/digest";

export async function holdFixture(
  p: Payload,
  db: pg.Client,
  mode: "single" | "split" | "siblings" = "single",
) {
  const siblings = mode === "siblings";
  const split = mode === "split";
  const a = await allocationFixture(
    p,
    db,
    false,
    undefined,
    siblings ? "siblings" : "single",
    split ? "split" : undefined,
  );
  const installment = split ? 1 : 0;
  const { caseID, body, independent, boss, principal, x } = a.f;
  const expectedCustomerID = body.expectedCustomerID;
  const first = await a.command(await a.pay(60000), a.part(0, installment, 60000));
  await a.send(first);
  const past = await refundHistory(p, a, first, 15000);
  await past.approve();
  await past.begin();
  await past.record();
  await past.verify();
  const second = await a.command(
    await a.pay(50000),
    siblings ? a.part(1, 0, 10) : a.part(0, installment, split ? 10000 : 40000, 2, 2),
  );
  await a.send(second);
  const other = await refundHistory(p, a, second);
  await financeStorage(p, false, async ({ query }) => {
    await query(sql`INSERT INTO finance_payer_proofs(payment_key,root_id,payment_id,payer_ref,evidence_event,customer_id)
 SELECT ${other.paymentKey},r.id,r.payment_id,(p.command->>'payerRef')::uuid,v.event_id,${expectedCustomerID}
 FROM finance_payment_roots r JOIN finance_payments p ON p.id=r.payment_id
 JOIN finance_payment_reviews v ON v.payment_id=p.id AND v.verified WHERE r.payment_id=${second.objectID}`);
  });
  const reviewer = (await a.f.make(randomUUID())).user;
  const approver = { kind: "staff" as const, user: reviewer };
  const proposer = { kind: "staff" as const, user: independent };
  const customer = { kind: "customer" as const, customer: principal };
  await a.grant(Number(independent.id), "propose-refund", 3);
  await a.grant(Number(independent.id), "cancel-outflow", 4);
  const revoke = await a.grant(Number(reviewer.id), "approve-refund", 1);
  const { at } = x.f;
  const base = { ...past.base, expectedCaseRevision: await a.f.revision() };
  const grants = [];
  for (const [grantRevision, capability] of [
    "view-funds",
    "request-refund",
    "agree-refund",
  ].entries()) {
    grants.push(
      await financeCommand(p, boss, {
        protocol: "finance-v1",
        action: "grant-customer",
        operationKey: randomUUID(),
        expectedActorID: boss.id,
        caseID,
        expectedCaseRevision: base.expectedCaseRevision,
        targetCustomerID: expectedCustomerID,
        grantRevision,
        capability,
        startsAt: at(-1),
        expiresAt: at(3),
      }),
    );
  }
  const consentID = grants[2].objectID;
  const withdraw = () =>
    financeCommand(p, boss, {
      protocol: "finance-v1",
      action: "revoke-customer",
      operationKey: randomUUID(),
      expectedActorID: boss.id,
      caseID,
      expectedCaseRevision: base.expectedCaseRevision,
      targetCustomerID: expectedCustomerID,
      grantRevision: 3,
      grantID: consentID,
      reason: "Fictional withdrawal",
    });
  const state = () =>
    financeStorage(p, true, async (ctx) => {
      const result = await readBalances(ctx, caseID);
      assert.equal(result.status, "known");
      return result;
    });
  const overview = async (id: number) =>
    (await customerOverview(p, principal, caseID, expectedCustomerID)).refunds!.find(
      (r) => r.objectID === id,
    )!;
  const surplusKey = randomUUID();
  const defaultEvidence = randomUUID();
  const prepare = async (
    left: number,
    right: number,
    surplus = false,
    retainedMinor = 20000,
    evidenceRef = defaultEvidence,
  ) => {
    const { payments, installments } = await state();
    const line = installments[siblings && right ? 1 : installment];
    const entries = [past, other].flatMap((h, i) => {
      const amountMinor = i ? right : left;
      if (!amountMinor) return [];
      const e = h.approval.entries[0];
      const payment = payments.find((v) => v.id === (i ? second : first).objectID)!;
      const balanceRevision = payment.revision;
      return surplus
        ? [
            {
              kind: "overpayment",
              balanceRevision,
              paymentKey: e.paymentKey,
              allocationKey: surplusKey,
              allocationRevision: balanceRevision,
              amountMinor,
              currency: e.currency,
              destinationRef: e.destinationRef,
            },
          ]
        : [
            {
              ...e,
              amountMinor,
              balanceRevision,
              lineRevision: line.lineRevision,
              installmentRevision: line.installmentRevision,
              allocationRevision: payment.details.get(e.allocationKey)!.revision,
            },
          ];
    });
    const common = {
      ...base,
      entries,
      aftercareKey: randomUUID(),
      aftercareRevision: 1,
      refundTermsVersion: 1,
      basisDigest: base.termsDigest,
    };
    const request = {
      ...common,
      action: "request-refund",
      expectedCustomerID,
      operationKey: randomUUID(),
      objectID: null,
      expectedRevision: 0,
      reason: "Fictional request",
    };
    common.basisDigest = await previewRefund(p, customer, request);
    await refundCommand(p, customer, { ...request, basisDigest: common.basisDigest });
    const objectID = (
      await db.query("SELECT object_id FROM finance_receipts WHERE operation_key=$1", [
        request.operationKey,
      ])
    ).rows[0].object_id;
    const plan = { ...common, objectID, planVersion: 1, expiresAt: at(1) };
    const proposal = {
      ...plan,
      expectedRevision: 1,
      operationKey: randomUUID(),
      expectedActorID: independent.id,
      action: "propose-refund",
    };
    const assessment = {
      reason: surplus ? "overpayment" : "partial",
      communication: "Fictional",
      pending: null,
      items: [
        {
          origin: surplus ? other.paymentKey : line.lineId,
          retainedMinor: surplus ? 0 : retainedMinor,
          refundableFeeMinor: 0,
          nonRefundableFeeMinor: surplus ? 0 : siblings ? 1 : 10000,
          evidenceRef,
        },
      ],
    };
    const signature = decisionSeal(p, "refund-assessment-v1", [
      digestOutflow(parseOutflow(proposal)),
      assessment,
    ]);
    await refundCommand(p, proposer, proposal, { assessment, signature });
    const current = await overview(objectID);
    const record = () =>
      financeStorage(p, true, async (ctx) => {
        const row = (await signedOutflows(ctx, caseID)).findLast(
          (r) => r.objectID === objectID && r.refundRecord,
        )!;
        return { event: row.event, plan: refundRecord(row) };
      });
    const cancel = async (i: number, expectedRevision = 4) => {
      const { event, plan } = await record();
      const {
        allocationKey,
        allocationRevision,
        paymentKey,
        destinationRef,
        currency,
        amountMinor,
      } = entries[i];
      const hold = {
        kind: "refund",
        approvalID: event,
        holdKey: plan.holdKeys![i],
        holdRevision: 1,
        allocationKey,
        allocationRevision,
        paymentKey,
        destinationRef,
        currency,
        amountMinor,
      };
      return {
        ...base,
        expectedActorID: independent.id,
        action: "cancel-outflow",
        operationKey: randomUUID(),
        objectID,
        expectedRevision,
        hold,
        reason: "Fictional cancellation",
      };
    };
    const consent = { ...plan, planDigest: current.planDigest };
    const agree = {
      ...consent,
      operationKey: randomUUID(),
      action: "agree-refund",
      expectedCustomerID,
      expectedRevision: 2,
      agree: true,
    };
    await refundCommand(p, customer, agree);
    const approval = {
      ...consent,
      operationKey: randomUUID(),
      action: "approve-refund",
      expectedActorID: reviewer.id,
      expectedRevision: 3,
      consentDigest: digestOutflow(parseOutflow(agree)),
    };
    return {
      approval,
      objectID,
      cancel,
      record,
      publicLimit: current.lines[0].limitMinor,
      limit: (await record()).plan.lines[0].limitMinor,
      send: () => refundCommand(p, approver, approval),
    };
  };
  return { a, approver, proposer, prepare, base, overview, state, revoke, withdraw };
}

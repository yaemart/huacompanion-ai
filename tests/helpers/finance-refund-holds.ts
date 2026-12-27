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

type PaymentMode =
  | "direct"
  | "mixed"
  | "collection"
  | "reduce"
  | "hundred"
  | "single"
  | "split"
  | "siblings"
  | "journey"
  | "amended"
  | "commission"
  | "working";
async function initialPayments(
  p: Payload,
  db: pg.Client,
  mode: PaymentMode,
  secondAccount?: number,
) {
  const split = mode === "split";
  const siblings = mode === "siblings";
  if (mode === "reduce") {
    const { amendmentFixture } = await import("./finance-amendment-fixture");
    const cut = await amendmentFixture(p, db, 420, false, 10000, undefined, "hundred");
    const past = await refundHistory(p, cut.a, cut.original);
    return {
      a: cut.a,
      first: cut.original,
      second: cut.original,
      past,
      other: past,
      installment: 0,
      base: past.base,
      revision: 2,
      cut,
    };
  }
  if (mode === "mixed" || mode === "collection" || mode === "direct") {
    const direct = mode === "direct";
    const cut =
      mode === "mixed"
        ? await (
            await import("./finance-amendment-fixture")
          ).amendmentFixture(p, db, 180, true, 100000, undefined, "collection")
        : undefined;
    const a =
      cut?.a ??
      (await allocationFixture(
        p,
        db,
        direct,
        undefined,
        undefined,
        direct ? "direct-deposit" : "collection",
      ));
    const index = direct ? 1 : 2;
    if (secondAccount) {
      const first = await a.command(await a.pay(5000), a.part(index, 0, 5000));
      await a.send(first);
      const second = await a.command(
        await a.pay(5000, undefined, secondAccount),
        a.part(index, 0, 5000, 2, 2),
      );
      await a.send(second);
      const past = await refundHistory(p, a, first);
      const other = await refundHistory(p, a, second);
      return { a, first, second, past, other, installment: 3, base: past.base, revision: null };
    }
    const amount = a.plan.lines[index].amountMinor;
    const first = await a.command(await a.pay(amount), a.part(index, 0, amount));
    await a.send(first);
    const past = await refundHistory(p, a, first);
    return {
      a,
      first,
      second: first,
      past,
      other: past,
      installment: direct ? 2 : cut ? 2 : 3,
      base: past.base,
      cut,
      revision: cut ? 1 : null,
    };
  }
  if (mode === "hundred") {
    const a = await allocationFixture(p, db, false, undefined, "single", "hundred");
    const first = await a.command(await a.pay(10000), a.part(0, 0, 10000));
    await a.send(first);
    const past = await refundHistory(p, a, first);
    return {
      a,
      first,
      second: first,
      past,
      other: past,
      installment: 0,
      base: past.base,
      revision: null,
    };
  }
  if (mode === "working" || mode === "commission") {
    const { gateFixture } = await import("./finance-gate-fixture");
    const earned = mode === "commission";
    const gate = await gateFixture(p, db, earned ? "commission" : "waived");
    const { a } = gate;
    const booking = await gate.book(earned ? 8 * 3600000 : 3600000);
    const amount = earned ? 80000 : 100000;
    const first = await a.command(await a.pay(amount), a.part(0, 0, amount));
    await a.send(first);
    const past = await refundHistory(p, a, first);
    await booking.wait();
    await gate.start();
    if (earned) {
      const { recordWork } = await import("../../src/server/delivery/execution");
      await recordWork(p, a.f.actor, {
        ...gate.execution(4),
        unit: "minute",
        amount: 480,
        performedAt: new Date().toISOString(),
        goal: "achieved",
        summary: "Completed",
        complete: true,
        actionTaken: "Fictional work",
        evidence: "Private report",
      });
    }
    return {
      a,
      first,
      second: first,
      past,
      other: past,
      installment: 0,
      base: past.base,
      revision: earned ? 5 : 4,
      gate,
    };
  }
  if (mode === "amended" || mode === "journey") {
    const { amendmentFixture } = await import("./finance-amendment-fixture");
    const { providerExit } = await import("./finance-journey");
    const cut =
      mode === "journey"
        ? await amendmentFixture(p, db, 180, true, 100000, (a, id) => providerExit(p, db, a, id))
        : await amendmentFixture(p, db);
    if (mode === "journey") {
      const offer = await cut.prepare();
      await offer.approve();
      await offer.send();
      await offer.confirm(await offer.command("decline"));
    }
    const offer = await cut.prepare();
    await offer.approve();
    await offer.send();
    await offer.confirm(await offer.command());
    const { source } = await cut.balances();
    const past = await refundHistory(p, cut.a, cut.original);
    const revision = (
      await db.query("SELECT max(revision) r FROM delivery_arrangements WHERE item_id=$1", [
        cut.itemID,
      ])
    ).rows[0].r;
    const base = {
      ...past.base,
      termsVersion: source.version,
      termsDigest: source.digest,
      effectiveFingerprint: source.plan.effectiveFingerprint,
    };
    return {
      a: cut.a,
      first: cut.original,
      second: cut.original,
      past,
      other: past,
      installment: 0,
      base,
      revision: revision ?? 1,
    };
  }
  const a = await allocationFixture(
    p,
    db,
    false,
    undefined,
    siblings ? "siblings" : "single",
    split ? "split" : undefined,
  );
  const installment = split ? 1 : 0;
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

  return { a, first, second, past, other, installment, base: past.base, revision: null };
}

export async function holdFixture(
  p: Payload,
  db: pg.Client,
  mode: PaymentMode = "single",
  secondAccount?: number,
) {
  const siblings = mode === "siblings";
  const amended = mode === "amended" || mode === "journey";
  const {
    a,
    first,
    second,
    past,
    other,
    installment,
    base: initial,
    revision,
    cut,
    gate,
  } = await initialPayments(p, db, mode, secondAccount);
  const { caseID, body, independent, boss, principal, x } = a.f;
  const expectedCustomerID = body.expectedCustomerID;
  await financeStorage(p, false, async ({ query }) => {
    if (secondAccount)
      await query(sql`INSERT INTO finance_payer_proofs(payment_key,root_id,payment_id,payer_ref,evidence_event,customer_id)
 SELECT ${past.paymentKey},r.id,r.payment_id,(p.command->>'payerRef')::uuid,v.event_id,${expectedCustomerID}
 FROM finance_payment_roots r JOIN finance_payments p ON p.id=r.payment_id
 JOIN finance_payment_reviews v ON v.payment_id=p.id AND v.verified WHERE r.payment_id=${first.objectID}`);
    await query(sql`INSERT INTO finance_payer_proofs(payment_key,root_id,payment_id,payer_ref,evidence_event,customer_id)
 SELECT ${other.paymentKey},r.id,r.payment_id,(p.command->>'payerRef')::uuid,v.event_id,${expectedCustomerID}
 FROM finance_payment_roots r JOIN finance_payments p ON p.id=r.payment_id
 JOIN finance_payment_reviews v ON v.payment_id=p.id AND v.verified WHERE r.payment_id=${second.objectID}`);
  });
  const reviewer = (await a.f.make(randomUUID())).user;
  const approver = { kind: "staff" as const, user: reviewer };
  const proposer = { kind: "staff" as const, user: independent };
  const customer = { kind: "customer" as const, customer: principal };
  await a.grant(Number(independent.id), "propose-refund", mode === "direct" ? 4 : 3);
  await a.grant(Number(independent.id), "cancel-outflow", mode === "direct" ? 5 : 4);
  const revoke = await a.grant(Number(reviewer.id), "approve-refund", 1);
  const { at } = x.f;
  const base = { ...initial, expectedCaseRevision: await a.f.revision() };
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
    retainedMinor = mode === "reduce"
      ? 7000
      : mode === "commission" ||
          mode === "direct" ||
          mode === "mixed" ||
          mode === "hundred" ||
          mode === "collection"
        ? 0
        : amended
          ? 30000
          : 20000,
    evidenceRef = defaultEvidence,
    aftercareKey = randomUUID(),
  ) => {
    const { payments, installments } = await state();
    const line = installments[siblings && right ? 1 : installment];
    const entries = [past, other].flatMap((h, i) => {
      const amountMinor = i ? right : left;
      if (!amountMinor) return [];
      const e = h.approval.entries[0];
      const payment = payments.find((v) => v.id === (i ? second : first).objectID)!;
      const balanceRevision = payment.revision;
      return surplus && i === 1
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
              ...(revision ? { itemKey: e.lineId, itemRevision: revision } : {}),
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
      aftercareKey,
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
        ...(left || !surplus
          ? [
              {
                origin: line.lineId,
                retainedMinor,
                refundableFeeMinor: 0,
                nonRefundableFeeMinor:
                  mode === "commission" ||
                  mode === "hundred" ||
                  mode === "mixed" ||
                  mode === "collection" ||
                  mode === "direct" ||
                  mode === "reduce" ||
                  amended
                    ? 0
                    : siblings
                      ? 1
                      : 10000,
                evidenceRef,
              },
            ]
          : []),
        ...(surplus
          ? [
              {
                origin: other.paymentKey,
                retainedMinor: 0,
                refundableFeeMinor: 0,
                nonRefundableFeeMinor: 0,
                evidenceRef: randomUUID(),
              },
            ]
          : []),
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
      proposal,
      approval,
      objectID,
      cancel,
      record,
      publicLimit: current.lines[0].limitMinor,
      limit: (await record()).plan.lines[0].limitMinor,
      send: () => refundCommand(p, approver, approval),
    };
  };
  return { a, gate, cut, approver, proposer, prepare, base, overview, state, revoke, withdraw };
}

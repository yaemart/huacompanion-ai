import { createHmac, randomUUID } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import type { allocationFixture } from "./finance-allocate-fixture";
import { parseOutflow, parseOutflowReceipt } from "../../src/lib/finance/outflow-protocol";
import { digestOutflow, digestOutflowReceipt } from "../../src/lib/finance/digest";
import { financeStorage } from "../../src/server/finance/storage";
import { outflowFacts } from "../../src/server/finance/outflow-history";
import type { DeliveryContext } from "../../src/server/delivery/resource-transaction";

type Fixture = Awaited<ReturnType<typeof allocationFixture>>;
export async function refundHistory(
  p: Payload,
  a: Fixture,
  original: Awaited<ReturnType<Fixture["command"]>>,
  refund = 30,
  surplus = false,
) {
  const { caseID, termsVersion, termsDigest, effectiveFingerprint, expectedCaseRevision } =
    original;
  let actor = Number(a.f.independent.id);
  const first = original.entries[0];
  const objectKey = randomUUID();
  const paymentKey = randomUUID();
  const right = randomUUID();
  const holdKey = randomUUID();
  const attemptKey = randomUUID();
  const aftercareKey = randomUUID();
  const destinationRef = randomUUID();
  const proof = randomUUID();
  const allocationKey = surplus ? randomUUID() : first.sourceDetailID;
  const amount = { amountMinor: refund, currency: first.currency };
  const base = {
    protocol: "finance-outflow-v1",
    caseID,
    termsVersion,
    termsDigest,
    effectiveFingerprint,
    expectedCaseRevision,
  };
  const source = { ...amount, allocationKey, allocationRevision: 3, paymentKey, destinationRef };
  const approval = {
    entries: [
      {
        ...source,
        kind: "installment",
        itemKey: null,
        itemRevision: null,
        lineId: first.lineId,
        sourceVersion: first.sourceVersion,
        installmentID: first.installmentID,
        lineRevision: 2,
        installmentRevision: 2,
        balanceRevision: 3,
      },
    ],
    aftercareKey,
    aftercareRevision: 1,
    basisDigest: termsDigest,
    refundTermsVersion: 1,
    planVersion: 1,
    planDigest: termsDigest,
    consentDigest: termsDigest,
    expiresAt: "2030-01-01T00:00:00.000Z",
  };
  const reference = randomUUID().replaceAll("-", "").toUpperCase();
  const external = {
    ...amount,
    channel: "fixture-bank",
    merchantAccountID: 1,
    reference,
    occurredAt: "2026-12-23T10:30:00+08:00",
    evidence: { source: "channel", reference: proof, contentDigest: termsDigest },
  };
  let previous: number | null = null;
  let revision = 0;
  let approvalID = 0;
  let originalEventID = 0;
  let recorded = "";
  const beneficiaryRef = randomUUID();
  let payableID = 0;
  const settlement = () => ({
    beneficiaryRef,
    destinationRef,
    entries: [{ ...amount, payableID, payableRevision: 1, allocationRevision: 1 }],
  });
  const hold = () =>
    payableID
      ? { kind: "settlement", ...settlement(), ...amount, approvalID, holdKey, holdRevision: 1 }
      : { kind: "refund", ...source, approvalID, holdKey, holdRevision: 1 };
  const attempt = () => ({ hold: hold(), attemptKey });
  async function append(
    action: string,
    fields: object,
    write?: (ctx: DeliveryContext, event: number) => Promise<void>,
    bad = false,
  ) {
    const operationKey = randomUUID();
    const customer = action === "agree-refund" ? a.f.body.expectedCustomerID : null;
    const kind = customer ? "customer" : "staff";
    const idForEvent = customer ?? actor;
    const cmd = parseOutflow({
      ...base,
      operationKey,
      ...(customer ? { expectedCustomerID: customer } : { expectedActorID: actor }),
      action,
      objectID: action === "propose-payable" || action === "request-refund-for-case" ? null : 1,
      expectedRevision:
        action === "propose-payable" || action === "request-refund-for-case"
          ? 0
          : Math.max(1, revision),
      ...fields,
    });
    const result = parseOutflowReceipt({
      protocol: base.protocol,
      action,
      operationKey,
      objectID: surplus ? 2 : 1,
      revision: cmd.expectedRevision + 1,
      resultCode: "recorded",
    });
    const input = digestOutflow(cmd);
    const next = await financeStorage(p, false, async (ctx) => {
      const { query } = ctx;
      const event = Number(
        (
          await query(sql`INSERT INTO finance_events(actor_kind,actor_id,staff_id,customer_id,operation_key,action,input_digest,fact_digest)
 VALUES(${kind},${idForEvent},${customer ? null : actor},${customer},${operationKey},${action},${input},${termsDigest}) RETURNING id`)
        ).rows[0].id,
      );
      const id = Number(
        (
          await query(sql`INSERT INTO finance_outflows(event_id,action,case_id,terms_id,object_key,revision,previous_id,command)
 VALUES(${event},${action},${caseID},${a.termsID},${objectKey},${revision + 1},${previous},${JSON.stringify(cmd)}::jsonb) RETURNING id`)
        ).rows[0].id,
      );
      await write?.(ctx, event);
      const signature = createHmac("sha256", p.secret)
        .update(
          JSON.stringify([
            "finance-outflow-v1/" + kind,
            idForEvent,
            event,
            digestOutflowReceipt(cmd, result, termsDigest),
            await outflowFacts(ctx, event),
          ]),
        )
        .digest("hex");
      await query(sql`INSERT INTO finance_receipts(event_id,actor_kind,actor_id,operation_key,action,input_digest,fact_digest,object_id,revision,result_code,signature)
 VALUES(${event},${kind},${idForEvent},${operationKey},${action},${input},${termsDigest},${result.objectID},${result.revision},'recorded',${bad ? "0".repeat(64) : signature})`);
      return id;
    });
    previous = next;
    revision++;
    return input;
  }
  function refundStep(action: string, fields: object, proofExists = true) {
    return append(action, fields, async ({ query }, event) => {
      if (action === "approve-refund") approvalID = event;
      if (!proofExists)
        await query(sql`INSERT INTO finance_payer_proofs(payment_key,root_id,payment_id,payer_ref,evidence_event,customer_id)
 SELECT ${paymentKey},r.id,r.payment_id,(p.command->>'payerRef')::uuid,v.event_id,${a.f.body.expectedCustomerID}
 FROM finance_payment_roots r JOIN finance_payments p ON p.id=r.payment_id
 JOIN finance_payment_reviews v ON v.payment_id=p.id AND v.verified WHERE r.payment_id=${original.objectID}`);
      if (previous === null && surplus) {
        await query(sql`INSERT INTO finance_refund_rights(event_id,case_id,right_key,surplus_root_id,matter_key,currency)
 SELECT ${event},${caseID},${right},root_id,${aftercareKey},${first.currency} FROM finance_payer_proofs WHERE payment_key=${paymentKey}`);
        await query(sql`INSERT INTO finance_outflow_sources(event_id,case_id,source_key,root_id,currency,surplus)
 SELECT ${event},${caseID},${allocationKey},root_id,${first.currency},true FROM finance_payer_proofs WHERE payment_key=${paymentKey}`);
      } else if (previous === null) {
        await query(sql`INSERT INTO finance_refund_rights(event_id,case_id,right_key,origin_line,matter_key,currency)
 VALUES(${event},${caseID},${right},${first.lineId},${aftercareKey},${first.currency})`);
        await query(sql`INSERT INTO finance_outflow_sources(event_id,case_id,source_key,root_id,currency,detail_id,batch_id,surplus)
 SELECT ${event},${caseID},${allocationKey},root_id,${first.currency},${allocationKey},id,false FROM finance_allocation_batches WHERE batch_key=${original.batchKey}`);
      }
      await query(sql`INSERT INTO finance_refunds(event_id,case_id,aftercare_key,basis_digest,currency,amount_minor)
 VALUES(${event},${caseID},${aftercareKey},${termsDigest},${first.currency},${refund})`);
      await query(sql`INSERT INTO finance_refund_parts(event_id,case_id,currency,amount_minor,right_key,source_key,source_revision,destination_ref)
 VALUES(${event},${caseID},${first.currency},${refund},${right},${allocationKey},3,${destinationRef})`);
    });
  }
  return {
    paymentKey,
    approval,
    base,
    attempt,
    external,
    refundStep,
    surplusRequest: {
      aftercareKey,
      aftercareRevision: 1,
      basisDigest: termsDigest,
      refundTermsVersion: 1,
      reason: "Fictional surplus",
      entries: [{ ...source, kind: "overpayment", balanceRevision: 2 }],
    },
    asStaff: (id: number) => {
      actor = id;
    },
    recordDigest: () => recorded,
    returnRemittance: async (mismatch: boolean) => {
      const evidence = { ...external.evidence, reference: randomUUID() };
      const returned = {
        ...external,
        amountMinor: 20,
        originalEventID,
        allocationKey,
        allocationRevision: 3,
        reference: randomUUID().replaceAll("-", "").toUpperCase(),
        evidence,
      };
      const recordDigest = await append("record-remittance-return", returned, async ({ query }) => {
        await query(sql`INSERT INTO finance_payment_evidence(reference,case_id,source,content_digest)
         VALUES(${evidence.reference},${caseID},'channel',${termsDigest})`);
      });
      if (mismatch) returned.reference = "WRONG1234";
      await append(
        "verify-remittance-return",
        { ...returned, recordDigest },
        async ({ query }, event) => {
          await query(sql`INSERT INTO finance_outflow_transactions(event_id,case_id,currency,amount_minor,channel,merchant_account_id,
          direction,normalized,normalization_version,evidence) VALUES(${event},${caseID},${first.currency},${returned.amountMinor},'fixture-bank',1,
          'inbound',${returned.reference},1,${evidence.reference})`);
        },
      );
    },
    remit: async () => {
      await append(
        "propose-payable",
        {
          ...amount,
          beneficiaryRef,
          contractVersion: 1,
          basisDigest: termsDigest,
          dueAt: "2030-01-01T00:00:00.000Z",
          basis: { kind: "remittance", paymentKey, allocationKey, allocationRevision: 3 },
        },
        async ({ query }, event) => {
          await query(sql`INSERT INTO finance_outflow_sources(event_id,case_id,source_key,root_id,currency,detail_id,batch_id,surplus)
 SELECT ${event},${caseID},${allocationKey},root_id,${first.currency},${allocationKey},id,false FROM finance_allocation_batches WHERE batch_key=${original.batchKey}`);
          payableID = Number(
            (
              await query(sql`INSERT INTO finance_payables
 (event_id,case_id,source_key,beneficiary,contract_version,kind,collection_key,due_at,currency,amount_minor)
 VALUES(${event},${caseID},${randomUUID()},${beneficiaryRef},1,'remittance',${allocationKey},now(),${first.currency},${refund}) RETURNING payable_id`)
            ).rows[0].payable_id,
          );
        },
      );
      await append(
        "approve-settlement",
        { ...settlement(), expiresAt: "2030-01-01T00:00:00.000Z", proposalDigest: termsDigest },
        async ({ query }, event) => {
          approvalID = event;
          await query(sql`INSERT INTO finance_settlements(event_id,case_id,beneficiary,destination_ref,currency,amount_minor)
 VALUES(${event},${caseID},${beneficiaryRef},${destinationRef},${first.currency},${refund})`);
          await query(sql`INSERT INTO finance_settlement_allocations(event_id,case_id,beneficiary,currency,amount_minor,payable_id,allocation_revision)
 VALUES(${event},${caseID},${beneficiaryRef},${first.currency},${refund},${payableID},1)`);
        },
      );
    },
    approve: (proofExists = false) => refundStep("approve-refund", approval, proofExists),
    cancel: (bad = false) =>
      append("cancel-outflow", { hold: hold(), reason: "Fictional cancellation" }, undefined, bad),
    begin: () =>
      append("start-outflow", attempt(), async ({ query }, event) => {
        await query(sql`INSERT INTO finance_outflow_attempts(event_id,case_id,attempt_key,hold_key,approval_id,currency,amount_minor)
 VALUES(${event},${caseID},${attemptKey},${holdKey},${approvalID},${first.currency},${refund})`);
      }),
    unknown: () =>
      append("mark-outflow-unknown", { ...attempt(), reason: "Fictional channel delay" }),
    failWithoutEvidence: () =>
      append("fail-outflow", {
        ...attempt(),
        reason: "Channel claims failure",
        evidence: external.evidence,
      }),
    record: async () => {
      recorded = await append(
        "record-outflow",
        { ...attempt(), ...external },
        async ({ query }) => {
          await query(sql`INSERT INTO finance_payment_evidence(reference,case_id,source,content_digest)
 VALUES(${proof},${caseID},'channel',${termsDigest})`);
        },
      );
    },
    verify: () =>
      append(
        "verify-outflow",
        { ...attempt(), ...external, recordDigest: recorded },
        async ({ query }, event) => {
          originalEventID = event;
          await query(sql`INSERT INTO finance_outflow_transactions(event_id,case_id,attempt_key,currency,amount_minor,channel,merchant_account_id,
 direction,normalized,normalization_version,evidence) VALUES(${event},${caseID},${attemptKey},${first.currency},${refund},'fixture-bank',1,
 'outbound',${reference},1,${proof})`);
        },
      ),
  };
}

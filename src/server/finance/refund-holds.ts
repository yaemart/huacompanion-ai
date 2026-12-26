import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import type { OutflowCommand } from "../../lib/finance/types";
import { decisionSeal } from "../delivery/decision-transaction";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { OutflowScope } from "./outflow-access";
import { signedOutflows, type SignedOutflow } from "./outflow-history";
import { fail } from "./receipts";
import { disclosedLines, readAssessment } from "./refund-assessment";
import { refundBasis } from "./refund-basis";
import { appendRefund } from "./refund-journal";
import { consentRights, refundRecord, type RefundPlan } from "./refund-plan";

type Approval = Extract<OutflowCommand, { action: "approve-refund" }>;
type Cancel = Extract<OutflowCommand, { action: "cancel-outflow" }>;
export type HoldCommand = Approval | Cancel;

// An application number is never a new entitlement. Keep the cumulative deductions
// consistent across all approvals on the original line, including other payments.
function checkDeductions(rows: SignedOutflow[], plan: RefundPlan) {
  for (const row of rows) {
    if (row.cmd.action !== "approve-refund" || !row.refundRecord) continue;
    const previous = refundRecord(row).review?.assessment.items ?? fail(503);
    for (const item of plan.review!.assessment.items) {
      if (
        item.nonRefundableFeeMinor &&
        previous.some(
          (p) =>
            p.nonRefundableFeeMinor > 0 &&
            p.evidenceRef === item.evidenceRef &&
            p.origin !== item.origin,
        )
      )
        return fail(409);
      const prior = previous.find((p) => p.origin === item.origin);
      if (!prior) continue;
      if (
        item.retainedMinor < prior.retainedMinor ||
        item.nonRefundableFeeMinor !== prior.nonRefundableFeeMinor ||
        (prior.nonRefundableFeeMinor > 0 && item.evidenceRef !== prior.evidenceRef)
      )
        return fail(409);
    }
  }
}

export async function checkRefundApproval(
  ctx: DeliveryContext,
  scope: OutflowScope,
  cmd: Omit<Approval, "operationKey" | "action" | "protocol" | "expectedActorID">,
) {
  const rows = await signedOutflows(ctx, cmd.caseID);
  const chain = rows.filter((r) => r.objectID === cmd.objectID);
  const consent = chain.at(-1);
  const offer = chain.at(-2);
  if (
    !consent ||
    consent.cmd.action !== "agree-refund" ||
    !offer ||
    offer.cmd.action !== "propose-refund" ||
    consent.input !== cmd.consentDigest ||
    consent.receipt.revision !== cmd.expectedRevision
  )
    return fail(409);
  const agree = consent.cmd;
  const plan = refundRecord(consent);
  if (
    plan.status !== "agreed" ||
    !plan.review ||
    plan.review.assessment.pending ||
    plan.planDigest !== cmd.planDigest ||
    plan.planVersion !== cmd.planVersion ||
    plan.expiresAt !== cmd.expiresAt ||
    plan.basis.digest !== cmd.basisDigest ||
    agree.aftercareKey !== cmd.aftercareKey ||
    agree.aftercareRevision !== cmd.aftercareRevision ||
    agree.refundTermsVersion !== cmd.refundTermsVersion ||
    !same(agree.entries, cmd.entries) ||
    agree.termsVersion !== cmd.termsVersion ||
    agree.termsDigest !== cmd.termsDigest ||
    agree.effectiveFingerprint !== cmd.effectiveFingerprint ||
    agree.expectedCaseRevision !== cmd.expectedCaseRevision ||
    !same(plan.rights, await consentRights(ctx, agree.expectedCustomerID, cmd.caseID))
  )
    return fail(409);
  const review = readAssessment(ctx, offer.cmd, plan.review);
  const basis = await refundBasis(ctx, agree);
  const lines = disclosedLines(basis, scope, review);
  if (
    !review ||
    basis.digest !== cmd.basisDigest ||
    basis.customerID !== agree.expectedCustomerID ||
    lines.some((l) => l.disputed) ||
    decisionSeal(ctx.p, "refund-plan-v1", [offer.input, review, lines]) !== cmd.planDigest
  )
    return fail(409);
  checkDeductions(rows, plan);
  return { plan, consent };
}
export async function reserveRefund(ctx: DeliveryContext, scope: OutflowScope, cmd: Approval) {
  const { plan, consent } = await checkRefundApproval(ctx, scope, cmd);
  return appendRefund(
    ctx,
    scope,
    cmd,
    { ...plan, status: "approved", holdKeys: cmd.entries.map(() => randomUUID()) },
    consent,
  );
}

export async function refundHoldChain(
  ctx: DeliveryContext,
  cmd: Pick<
    Extract<OutflowCommand, { hold: unknown }>,
    "caseID" | "objectID" | "expectedRevision" | "hold"
  >,
) {
  const h = cmd.hold;
  if (h.kind !== "refund") return fail(403);
  const chain = (await signedOutflows(ctx, cmd.caseID)).filter((r) => r.objectID === cmd.objectID);
  const approval = chain.find((r) => r.event === h.approvalID);
  const latest = chain.at(-1);
  if (
    !approval?.refundRecord ||
    approval.cmd.action !== "approve-refund" ||
    !latest ||
    latest.receipt.revision !== cmd.expectedRevision
  )
    return fail(409);
  const plan = refundRecord(approval);
  const index = approval.cmd.entries.findIndex((e) => e.allocationKey === h.allocationKey);
  if (
    plan.status !== "approved" ||
    plan.holdKeys?.[index] !== h.holdKey ||
    h.holdRevision !== 1 ||
    approval.cmd.entries[index]?.allocationRevision !== h.allocationRevision
  )
    return fail(409);
  const steps = chain.filter(
    ({ cmd: c }) =>
      "hold" in c &&
      c.hold.kind === "refund" &&
      c.hold.approvalID === h.approvalID &&
      c.hold.allocationKey === h.allocationKey,
  );
  return {
    latest,
    plan,
    steps,
    approverID: approval.cmd.expectedActorID,
    source: plan.basis.sources[index],
  };
}

export async function cancelRefund(ctx: DeliveryContext, scope: OutflowScope, cmd: Cancel) {
  const { latest, plan, steps } = await refundHoldChain(ctx, cmd);
  if (steps.length) return fail(409);
  return appendRefund(ctx, scope, cmd, plan, latest);
}

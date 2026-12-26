import { isDeepStrictEqual as same } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import { digestOutflow } from "../../lib/finance/digest";
import { safeOutflowReceipt } from "../../lib/finance/outflow-protocol";
import { decisionSeal } from "../delivery/decision-transaction";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { OutflowScope } from "./outflow-access";
import {
  signedOutflows,
  type SignedOutflow,
  refundStages,
  type PartStage,
} from "./outflow-history";
import { refundBasis, type RefundBasis, type RefundCommand } from "./refund-basis";
import { disclosedLines, type Assessment } from "./refund-assessment";
import { appendRefund } from "./refund-journal";
import { fail } from "./receipts";
import { customerGrant } from "./grants";

export async function consentRights(ctx: DeliveryContext, id: number, caseID: number) {
  const view = await customerGrant(ctx, id, caseID, "view-funds");
  const consent = await customerGrant(ctx, id, caseID, "agree-refund");
  return [view.id, consent.id, ...view.sources];
}

export type RefundPlan = {
  rights?: number[];
  holdKeys?: string[];
  status: "requested" | "proposed" | "agreed" | "rejected" | "approved";
  basis: RefundBasis;
  lines: ReturnType<typeof disclosedLines>;
  review: Assessment | null;
  planVersion: number;
  planDigest: string | null;
  expiresAt: string | null;
  reopened: boolean;
};

export function refundRecord(row: SignedOutflow): RefundPlan {
  if (typeof row.refundRecord !== "string" || !("aftercareKey" in row.cmd)) return fail(503);
  const plan: RefundPlan = JSON.parse(row.refundRecord);
  if (
    plan.basis.digest !== row.cmd.basisDigest ||
    plan.basis.aftercareKey !== row.cmd.aftercareKey ||
    !same(
      plan.basis.sources.map((s) => s.entry),
      row.cmd.entries,
    )
  )
    return fail(503);
  return plan;
}

type Proposal = Extract<RefundCommand, { action: "propose-refund" }>;
type Decision = Extract<RefundCommand, { action: "agree-refund" | "reject-refund" }>;
type Request = Extract<RefundCommand, { objectID: null }>;

async function current(ctx: DeliveryContext, cmd: Proposal | Decision) {
  const rows = await signedOutflows(ctx, cmd.caseID);
  const row = rows.findLast((r) => r.objectID === cmd.objectID);
  if (
    !row ||
    row.receipt.revision !== cmd.expectedRevision ||
    row.facts.refund?.aftercare_key !== cmd.aftercareKey
  )
    return fail(409);
  return { row, prior: refundRecord(row) };
}

async function checked(ctx: DeliveryContext, cmd: RefundCommand) {
  const basis = await refundBasis(ctx, cmd);
  if (basis.digest !== cmd.basisDigest) return fail(409);
  return basis;
}

async function requestRefund(ctx: DeliveryContext, scope: OutflowScope, cmd: Request) {
  if (
    cmd.aftercareRevision !== 1 ||
    (await signedOutflows(ctx, cmd.caseID)).some(
      (row) => row.facts.refund?.aftercare_key === cmd.aftercareKey,
    )
  )
    return fail(409);
  const basis = await checked(ctx, cmd);
  const plan: RefundPlan = {
    status: "requested",
    basis,
    lines: disclosedLines(basis, scope, null),
    review: null,
    planVersion: 0,
    planDigest: null,
    expiresAt: null,
    reopened: false,
  };
  return appendRefund(ctx, scope, cmd, plan);
}

export async function proposeRefund(
  ctx: DeliveryContext,
  scope: OutflowScope,
  cmd: Proposal,
  review: Assessment,
): Promise<RefundPlan> {
  const { prior } = await current(ctx, cmd);
  if (prior.status === "approved") return fail(409);
  const reopened = prior.status === "rejected";
  const basis = await checked(ctx, cmd);
  if (
    cmd.planVersion !== prior.planVersion + 1 ||
    cmd.aftercareRevision !== prior.basis.aftercareRevision + Number(reopened) ||
    basis.customerID !== prior.basis.customerID ||
    basis.lines.some((l) => !prior.basis.lines.some((old) => old.origin === l.origin))
  )
    return fail(409);
  const lines = disclosedLines(basis, scope, review);
  const planDigest = decisionSeal(ctx.p, "refund-plan-v1", [digestOutflow(cmd), review, lines]);
  return {
    status: "proposed",
    basis,
    review,
    lines,
    planDigest,
    expiresAt: cmd.expiresAt,
    planVersion: cmd.planVersion,
    reopened,
  };
}

async function decide(ctx: DeliveryContext, scope: OutflowScope, cmd: Decision) {
  const { row, prior } = await current(ctx, cmd);
  if (
    !(
      (prior.status === "proposed" && row.cmd.action === "propose-refund") ||
      (cmd.action === "reject-refund" &&
        prior.status === "agreed" &&
        row.cmd.action === "agree-refund")
    ) ||
    !prior.review ||
    prior.planDigest !== cmd.planDigest ||
    prior.planVersion !== cmd.planVersion ||
    prior.expiresAt !== cmd.expiresAt ||
    prior.basis.digest !== cmd.basisDigest ||
    !same(
      prior.basis.sources.map((s) => s.entry),
      cmd.entries,
    )
  )
    return fail(409);
  const basis = await checked(ctx, cmd);
  if (
    cmd.action === "agree-refund" &&
    (prior.review.assessment.pending ||
      basis.lines.some((l) => l.disputed) ||
      basis.customerID !== cmd.expectedCustomerID)
  )
    return fail(409);
  return appendRefund(
    ctx,
    scope,
    cmd,
    cmd.action === "agree-refund"
      ? {
          ...prior,
          status: "agreed",
          rights: await consentRights(ctx, cmd.expectedCustomerID, cmd.caseID),
        }
      : { ...prior, status: "rejected" },
    row,
  );
}

export async function agreeRefund(
  ctx: DeliveryContext,
  scope: OutflowScope,
  cmd: Extract<Decision, { action: "agree-refund" }>,
) {
  return safeOutflowReceipt(await decide(ctx, scope, cmd));
}

export async function recordRefund(
  ctx: DeliveryContext,
  scope: OutflowScope,
  cmd: RefundCommand,
  review: Assessment | null,
) {
  if (cmd.objectID === null) return safeOutflowReceipt(await requestRefund(ctx, scope, cmd));
  if (cmd.action === "agree-refund") return agreeRefund(ctx, scope, cmd);
  if (cmd.action === "reject-refund") return decide(ctx, scope, cmd);
  const plan = await proposeRefund(ctx, scope, cmd, review ?? fail(403));
  const { row } = await current(ctx, cmd);
  return appendRefund(ctx, scope, cmd, plan, row);
}

export async function customerRefunds(
  ctx: DeliveryContext,
  caseID: number,
  customerID: number,
  history?: SignedOutflow[],
) {
  const latest = new Map<number, SignedOutflow>();
  const revisions = new Map<number, number>();
  const rows = history ?? (await signedOutflows(ctx, caseID));
  for (const row of rows) {
    revisions.set(row.objectID, row.receipt.revision);
    if (row.refundRecord) latest.set(row.objectID, row);
  }
  const result = [];
  for (const row of latest.values()) {
    const plan = refundRecord(row);
    if (plan.basis.customerID !== customerID) continue;
    const { cmd } = row;
    if (!("aftercareKey" in cmd)) continue;
    const approved = cmd.action === "approve-refund";
    const stages = refundStages(rows, row.event);
    const stage = (key: string): PartStage => stages.get(key) ?? "approved";
    let status:
      | RefundPlan["status"]
      | PartStage
      | "expired"
      | "changed"
      | "pending"
      | "partially-cancelled"
      | "mixed" = plan.status;
    if (approved) {
      const active = new Set(cmd.entries.map((e) => stage(e.allocationKey)));
      if (active.size === 1) status = stage(cmd.entries[0].allocationKey);
      else if (active.has("unknown")) status = "unknown";
      else if (active.size === 2 && active.has("approved") && active.has("cancelled"))
        status = "partially-cancelled";
      else status = "mixed";
    }
    if (plan.status === "proposed" || plan.status === "agreed") {
      if (plan.review?.assessment.pending || plan.lines.some((l) => l.disputed)) status = "pending";
      if (
        (await ctx.query(sql`SELECT clock_timestamp()>=${plan.expiresAt}::timestamptz expired`))
          .rows[0].expired
      )
        status = "expired";
      if (!approved && !(await unchanged(ctx, cmd))) status = "changed";
    }
    result.push({
      objectID: row.objectID,
      revision: revisions.get(row.objectID) ?? row.receipt.revision,
      status,
      reason: plan.review?.assessment.reason ?? null,
      lines: plan.lines.map((line, index) =>
        plan.basis.lines[index].shared
          ? { ...line, limitMinor: null, heldMinor: null, refundedMinor: null }
          : line,
      ),
      planVersion: plan.planVersion,
      planDigest: plan.planDigest,
      refundTermsVersion: cmd.refundTermsVersion,
      expiresAt: plan.expiresAt,
      destinations: cmd.entries.map((e, index) => ({
        lineIndex: plan.basis.lines.findIndex((l) => l.origin === plan.basis.sources[index].origin),
        status: approved ? stage(e.allocationKey) : status,
        ...(approved
          ? {
              heldMinor: ["approved", "processing", "unknown", "recorded"].includes(
                stage(e.allocationKey),
              )
                ? e.amountMinor
                : 0,
            }
          : {}),
        amountMinor: e.amountMinor,
        currency: e.currency,
        route: plan.review ? ("original" as const) : ("pending" as const),
        paymentLabel: decisionSeal(ctx.p, "refund-public-source-v1", [
          caseID,
          customerID,
          e.paymentKey,
        ]).slice(0, 12),
      })),
    });
  }
  return result;
}

async function unchanged(ctx: DeliveryContext, cmd: RefundCommand) {
  try {
    return (await refundBasis(ctx, cmd)).digest === cmd.basisDigest;
  } catch (e) {
    if (e instanceof Error && [404, 409].includes(Reflect.get(e, "status"))) return false;
    throw e;
  }
}

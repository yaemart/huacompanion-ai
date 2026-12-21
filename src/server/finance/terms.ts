import { amendedReview } from "./amendment-review";
import { historicalContract } from "./historical";
import { createHash, timingSafeEqual } from "node:crypto";
import type { Payload } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { CrmError } from "../../lib/crm";
import { isFinance, isManager } from "../../cms/access";
import { digestCommand } from "../../lib/finance/digest";
import { financeReceipt, parseFinance } from "../../lib/finance/protocol";
import type { FinanceCommand, FinanceReceipt } from "../../lib/finance/types";
import { quoteCatalogContext } from "../business/quote-v3-catalog";
import { verifyQuoteV3ReviewProof } from "../business/quote-v3-revalidate";
import { QuoteV3CommitUnknown } from "../business/quote-v3-transaction";
import { recheckNativeStaff, type CrmActor } from "../crm/access";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { requireBoundGrant } from "./grants";
import { financePersonID } from "./identity";
import { fail, signFinanceReceipt } from "./receipts";
import { financeStorage } from "./storage";
import { FinanceCommitUnknown } from "./transaction";
import { frozenTerms, reviewedTerms, requireLiveTerms } from "./terms-facts";

export { freezeTerms, attachPaymentPlan, checkJointIntent, recordTermsReview } from "./terms-facts";
type Approval = Extract<FinanceCommand, { action: "approve-terms" }>;
type Reviewed =
  | Awaited<ReturnType<typeof reviewedTerms>>
  | NonNullable<Awaited<ReturnType<typeof amendedReview>>>;
export type ApprovedTerms = {
  id: number;
  supplement: boolean;
  expiresAt: string;
  terms: Reviewed["plan"];
  version: number;
  jointDigest: string;
  envelope: string;
  reviewEvent: number;
  approvalEvent: number;
};

function isAmended(t: Reviewed): t is NonNullable<Awaited<ReturnType<typeof amendedReview>>> {
  return "amendmentID" in t;
}

function validate(t: Reviewed, cmd: Approval) {
  if (
    cmd.objectID !== t.id ||
    cmd.caseID !== t.q.serviceCase ||
    cmd.termsDigest !== t.digest ||
    cmd.jointDigest !== t.binding ||
    cmd.expectedRevision !== t.version ||
    cmd.termsVersion !== t.version ||
    cmd.effectiveFingerprint !== t.plan.effectiveFingerprint
  )
    return fail(409);
}

async function authorize(t: Reviewed, staffID: number) {
  const { ctx, creator, reviewer, teamID, plan } = t;
  const actor = await ctx.p.findByID({ collection: "staff", id: staffID, req: ctx.req, depth: 0 });
  if (!actor.active || !isManager(actor) || !isFinance(actor)) return fail(403);
  if ((await financePersonID(ctx, staffID)) === (await financePersonID(ctx, creator)))
    return fail(403);
  if (
    t.proposal &&
    (await financePersonID(ctx, staffID)) ===
      (await financePersonID(ctx, t.proposal.expectedActorID))
  )
    return fail(403);
  const parties = new Map(
    [...plan.lines.map((l) => l.payee), ...("priorPayees" in t ? t.priorPayees : [])].map(
      (payee) => [payee.kind === "company" ? 0 : payee.id, payee],
    ),
  );
  for (const payee of parties.values()) {
    await requireBoundGrant(
      ctx,
      staffID,
      { teamID, caseID: plan.caseID, payee, capability: "approve-terms" },
      reviewer,
    );
  }
}

function envelope(t: Reviewed, actor: number, event: number) {
  return createHash("sha256")
    .update(JSON.stringify(["finance-envelope-v1", t.binding, t.event, t.reviewer, event, actor]))
    .digest("hex");
}

function receipt(cmd: Approval) {
  return financeReceipt({
    action: cmd.action,
    operationKey: cmd.operationKey,
    objectID: cmd.objectID,
    revision: cmd.termsVersion,
    resultCode: "recorded",
  });
}

async function proof(t: Reviewed) {
  const { ctx } = t;
  const table =
    "amendmentID" in t
      ? sql`(SELECT * FROM finance_amendment_approvals WHERE amendment_id=${t.amendmentID} AND review_id=${t.event})`
      : sql`finance_term_approvals`;
  const { rows } = await ctx.query(sql`SELECT a.command,a.envelope,r.* FROM ${table} a
    JOIN finance_receipts r ON r.event_id=a.event_id AND r.actor_kind='staff' WHERE a.terms_id=${t.id}`);
  const row = rows[0];
  if (!row) return fail(409);
  const cmd = parseFinance(row.command);
  if (cmd.action !== "approve-terms") return fail(503);
  validate(t, cmd);
  const result = receipt(cmd);
  const event = Number(row.event_id);
  const digest = envelope(t, cmd.expectedActorID, event);
  if (
    row.actor_id !== cmd.expectedActorID ||
    row.operation_key !== cmd.operationKey ||
    row.action !== cmd.action ||
    row.input_digest !== digestCommand(cmd) ||
    row.fact_digest !== t.binding ||
    row.envelope !== digest ||
    row.object_id !== t.id ||
    Number(row.revision) !== t.version ||
    row.result_code !== result.resultCode ||
    typeof row.signature !== "string" ||
    !timingSafeEqual(
      Buffer.from(row.signature),
      Buffer.from(signFinanceReceipt(ctx, cmd, result, t.binding, event)),
    )
  )
    return fail(503);
  await authorize(t, cmd.expectedActorID);
  return { cmd, result, event, digest };
}

// Derive controls from the same authorizations as the write. Never disclose the proof.
export async function paymentReviewState(t: Reviewed, staffID: number) {
  let canApprove = false;
  try {
    await requireLiveTerms(
      t.ctx,
      isAmended(t) ? t.expiresAt : (t.proposal?.expiresAt ?? t.q.expiresAt),
    );
    await proof(t);
    return { approved: true, canApprove };
  } catch (e) {
    if (!(e instanceof CrmError) || ![403, 404, 409].includes(e.status)) throw e;
  }
  const found = await t.ctx.query(
    isAmended(t)
      ? sql`SELECT 1 FROM finance_amendment_approvals WHERE amendment_id=${t.amendmentID} AND review_id=${t.event}`
      : sql`SELECT 1 FROM finance_term_approvals WHERE terms_id=${t.id}`,
  );
  if (!found.rows.length) {
    try {
      await requireLiveTerms(
        t.ctx,
        isAmended(t) ? t.expiresAt : (t.proposal?.expiresAt ?? t.q.expiresAt),
      );
      await authorize(t, staffID);
      canApprove = !isAmended(t) || t.amendmentStatus === "approved";
    } catch (e) {
      if (!(e instanceof CrmError) || ![403, 404, 409].includes(e.status)) throw e;
    }
  }
  return { approved: false, canApprove };
}

export async function requireApprovedTerms(
  ctx: DeliveryContext,
  caseID: number,
  fingerprint: string,
): Promise<ApprovedTerms> {
  const t: Reviewed =
    (await amendedReview(ctx, caseID, fingerprint, true)) ??
    (await reviewedTerms(await frozenTerms(ctx, caseID)));
  if (t.plan.effectiveFingerprint !== fingerprint) return fail(409);
  const checked = await proof(t);
  const expiresAt = isAmended(t) ? t.expiresAt : (t.proposal?.expiresAt ?? t.q.expiresAt);
  await requireLiveTerms(ctx, expiresAt);
  return {
    id: t.id,
    supplement: !!t.proposal,
    expiresAt,
    terms: t.plan,
    version: t.version,
    jointDigest: t.binding,
    envelope: checked.digest,
    reviewEvent: t.event,
    approvalEvent: checked.event,
  };
}

export async function existingApproval(
  ctx: DeliveryContext,
  user: CrmActor,
  key: string,
  input?: Approval,
) {
  const actor = await recheckNativeStaff(ctx.p, user, ctx.req);
  if (input && input.expectedActorID !== actor.id) return fail(403);
  const { rows } =
    await ctx.query(sql`SELECT t.id,t.case_id,m.command->>'effectiveFingerprint' fingerprint FROM finance_events e
    LEFT JOIN finance_term_approvals a ON e.id=a.event_id LEFT JOIN finance_amendment_approvals m ON e.id=m.event_id
    LEFT JOIN finance_terms t ON coalesce(a.terms_id,m.terms_id)=t.id
    WHERE e.staff_id=${actor.id} AND e.operation_key=${key}`);
  if (!rows.length) return null;
  if (!rows[0].id) return input ? fail(409) : null;
  const t = rows[0].fingerprint
    ? await amendedReview(ctx, Number(rows[0].case_id), String(rows[0].fingerprint), false)
    : await reviewedTerms(await frozenTerms(ctx, Number(rows[0].case_id), Number(rows[0].id)));
  if (!t) return fail(503);
  const { cmd, result } = await proof(t);
  if (input && digestCommand(input) !== digestCommand(cmd)) return fail(409);
  return result;
}

async function approve(ctx: DeliveryContext, user: CrmActor, cmd: Approval) {
  const prior = await existingApproval(ctx, user, cmd.operationKey, cmd);
  if (prior) return prior;
  const { p, req } = ctx;
  const scope = await quoteCatalogContext(p, user, cmd, req, true);
  if (!scope.manager) return fail(403);
  const t: Reviewed =
    (await amendedReview(ctx, cmd.caseID, cmd.effectiveFingerprint, true)) ??
    (await reviewedTerms(await frozenTerms(ctx, cmd.caseID)));
  validate(t, cmd);
  const actor = cmd.expectedActorID;
  await authorize(t, actor);
  if (isAmended(t)) {
    if (t.amendmentStatus !== "approved") return fail(409);
    await requireLiveTerms(ctx, t.expiresAt);
    await verifyQuoteV3ReviewProof(p, user, req, scope, t.q.id);
  } else {
    await verifyQuoteV3ReviewProof(p, user, req, scope, t.q.id, t.event);
    if (t.proposal) await historicalContract(ctx, t.plan, cmd.expectedCaseRevision);
    const current =
      await ctx.query(sql`SELECT id FROM service_quotes WHERE id=${t.q.id} AND status=${t.proposal ? "accepted" : "draft"}
    AND clock_timestamp()<${t.proposal?.expiresAt ?? t.q.expiresAt}::timestamptz AND NOT EXISTS(SELECT 1 FROM finance_term_approvals WHERE terms_id=${t.id})`);
    if (!current.rows.length) return fail(409);
  }
  const input = digestCommand(cmd);
  const result = receipt(cmd);
  const { rows } =
    await ctx.query(sql`INSERT INTO finance_events(actor_kind,actor_id,staff_id,operation_key,action,input_digest,fact_digest)
    VALUES('staff',${actor},${actor},${cmd.operationKey},${cmd.action},${input},${t.binding}) RETURNING id`);
  const event = Number(rows[0].id);
  if (isAmended(t)) {
    const stored =
      await ctx.query(sql`INSERT INTO finance_amendment_approvals(amendment_id,case_id,terms_id,review_id,event_id,command,envelope)
 VALUES(${t.amendmentID},${cmd.caseID},${t.id},${t.event},${event},${JSON.stringify(cmd)}::jsonb,${envelope(t, actor, event)})
 ON CONFLICT DO NOTHING RETURNING amendment_id`);
    if (!stored.rows.length) return fail(409);
  } else
    await ctx.query(sql`INSERT INTO finance_term_approvals(terms_id,event_id,command,envelope)
    VALUES(${t.id},${event},${JSON.stringify(cmd)}::jsonb,${envelope(t, actor, event)})`);
  await ctx.query(sql`INSERT INTO finance_receipts(actor_kind,actor_id,operation_key,action,input_digest,fact_digest,event_id,object_id,revision,result_code,signature)
    VALUES('staff',${actor},${cmd.operationKey},${cmd.action},${input},${t.binding},${event},${t.id},
    ${t.version},${result.resultCode},${signFinanceReceipt(ctx, cmd, result, t.binding, event)})`);
  return result;
}

export async function submitApproval(p: Payload, user: CrmActor, cmd: Approval) {
  let expected: FinanceReceipt | undefined;
  try {
    await financeStorage(p, false, async (ctx) => {
      expected = await approve(ctx, user, cmd);
    });
  } catch (error) {
    if (!(error instanceof QuoteV3CommitUnknown) || !expected) throw error;
  }
  try {
    const checked = await financeStorage(p, true, (ctx) =>
      existingApproval(ctx, user, cmd.operationKey, cmd),
    );
    if (checked && JSON.stringify(checked) === JSON.stringify(expected)) return checked;
  } catch {
    // Re-read using the original key before attempting another write.
  }
  throw new FinanceCommitUnknown();
}

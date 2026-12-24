import { hasOutflow } from "./outflow-balance";
import { createHash } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import { isFinance, relationID } from "../../cms/access";
import type { Correction } from "../../lib/finance/types";
import type { CrmActor } from "../crm/access";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { currentFinanceActor } from "./identity";
import { requireBoundGrant, reviewPayees } from "./grants";
import { parsePayment } from "./payment-receipts";
import { fail } from "./receipts";
import { acceptsPayment, readBalances } from "./balances";
import type { Request, Impact } from "./adjustment-receipts";

function cases(request: Request) {
  const { change, caseID } = request;
  return change.kind === "reassign"
    ? [caseID, change.targetCaseID].sort((a, b) => a - b)
    : [caseID];
}

export async function scope(
  ctx: DeliveryContext,
  user: CrmActor,
  cmd: Correction,
  request: Request,
  recheck = false,
) {
  const actor = await currentFinanceActor(ctx, user);
  if (actor.id !== cmd.expectedActorID) return fail(403);
  const teamID = relationID(actor.team);
  if (
    typeof teamID !== "number" ||
    request.caseID !== cmd.caseID ||
    request.objectID !== cmd.objectID
  )
    return fail(404);
  const ids = cases(request);
  // Intersect both grants before looking up the payment or taking either case lock.
  let allowed = await reviewPayees(ctx, user, teamID, cmd.caseID, cmd.action);
  if (request.change.kind === "reassign") {
    const target = await reviewPayees(ctx, user, teamID, request.change.targetCaseID, cmd.action);
    allowed = allowed.filter((id) => target.includes(id));
    if (!allowed.length) return fail(404);
  }
  const { rows } =
    await ctx.query(sql`SELECT p.command FROM finance_payments p JOIN finance_payment_assignments a ON a.payment_id=p.id
 WHERE p.id=${cmd.objectID} AND p.team_id=${teamID}
 AND coalesce((p.command->'payee'->>'id')::integer,0)=ANY(${"{" + allowed.join(",") + "}"}::integer[])
 AND (a.case_id=${cmd.caseID} OR EXISTS(SELECT 1 FROM finance_adjustments m WHERE m.payment_id=p.id AND m.moved AND m.target_case_id=${cmd.caseID}))`);
  if (!rows.length) return fail(404);
  const original = parsePayment(rows[0].command, false);
  if (original.action !== "register-payment") return fail(503);
  const grants = [];
  const review = cmd.action === "review-correction";
  if (recheck) {
    const applicant = await ctx.p.findByID({
      collection: "staff",
      id: request.expectedActorID,
      depth: 0,
      req: ctx.req,
    });
    if (!applicant?.active || !isFinance(applicant) || relationID(applicant.team) !== teamID)
      return fail(403);
  }
  for (const caseID of ids) {
    const target = { teamID, caseID, payee: original.payee };
    const own = await requireBoundGrant(
      ctx,
      actor.id,
      { ...target, capability: cmd.action },
      review ? request.expectedActorID : undefined,
    );
    const grant = recheck
      ? await requireBoundGrant(ctx, request.expectedActorID, {
          ...target,
          capability: "request-correction",
        })
      : own;
    grants.push(grant.result.objectID);
  }
  return { ids, grants, original };
}

// Both cases have already been authorized under the outer finance transaction.
// Lock each layer globally, not one complete case followed by another.
async function lockImpact(ctx: DeliveryContext, ids: number[], payment: number) {
  if (ctx.readOnly) return;
  const list = "{" + ids.join(",") + "}";
  await ctx.query(
    sql`SELECT id FROM service_quotes WHERE service_case_id=ANY(${list}::integer[]) ORDER BY id FOR UPDATE`,
  );
  await ctx.query(
    sql`SELECT id FROM delivery_items WHERE service_case_id=ANY(${list}::integer[]) ORDER BY id FOR UPDATE`,
  );
  await ctx.query(
    sql`SELECT id FROM finance_terms WHERE case_id=ANY(${list}::integer[]) ORDER BY id FOR UPDATE`,
  );
  await ctx.query(sql`SELECT id FROM finance_payment_roots WHERE payment_id=${payment} FOR UPDATE`);
  await ctx.query(sql`SELECT id FROM finance_payments WHERE id=${payment} FOR UPDATE`);
  await ctx.query(
    sql`SELECT id FROM finance_allocation_batches WHERE payment_id=${payment} ORDER BY id FOR UPDATE`,
  );
  await ctx.query(
    sql`SELECT event_id FROM finance_adjustments WHERE payment_id=${payment} ORDER BY event_id FOR UPDATE`,
  );
}

export async function impactState(
  ctx: DeliveryContext,
  request: Request,
  access: Awaited<ReturnType<typeof scope>>,
  pending: number | null,
) {
  const { change, caseID, objectID } = request;
  await lockImpact(ctx, access.ids, objectID);
  const read = { ...ctx, readOnly: true };
  const state = await readBalances(read, caseID);
  if (state.status !== "known") return fail(409);
  const p = state.payments.find((x) => x.id === objectID);
  if (!p) return fail(404);
  if (
    hasOutflow(p) ||
    p.originalEventID !== request.originalEventID ||
    p.revision !== request.expectedRevision + (pending ? 1 : 0) ||
    p.pending !== pending ||
    state.source.caseRevision !== request.expectedCaseRevision ||
    !p.principal
  )
    return fail(409);
  let targetTermsID: number | null = null;
  const targetRevision: (number | string)[] = [];
  if (change.kind === "reassign") {
    if (p.reconciliationHold) return fail(409);
    const target = await readBalances(read, change.targetCaseID);
    if (
      target.status !== "known" ||
      target.source.caseRevision !== change.expectedTargetCaseRevision ||
      target.source.blocked.size ||
      !acceptsPayment(target, p)
    )
      return fail(409);
    targetTermsID = target.source.termsID;
    // F10 digests for unamended targets already pin a unique immutable root.
    // A signed successor shares that root and must invalidate earlier requests.
    if (target.source.versions.length > 1) {
      targetRevision.push(
        target.source.version,
        target.source.plan.effectiveFingerprint,
        target.source.digest,
      );
    }
  }
  if (
    change.kind === "reverse" &&
    (change.currency !== p.currency || BigInt(change.amountMinor) > p.principal)
  )
    return fail(409);
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        "finance-impact-v1",
        objectID,
        request.originalEventID,
        request.expectedRevision,
        caseID,
        state.source.caseRevision,
        state.source.digest,
        p.rootID,
        p.previousMove,
        p.principal.toString(),
        p.unallocated.toString(),
        [...p.amounts].map(([id, n]) => [id, n.toString()]),
        targetTermsID,
        ...targetRevision,
        change,
      ]),
    )
    .digest("hex");
  const impact: Impact = {
    digest,
    grants: access.grants,
    rootID: p.rootID,
    previousMove: p.previousMove,
    termsID: p.termsID,
    targetTermsID,
  };
  const sealed = [...p.amounts.keys()].some((id) => state.source.closed.has(id));
  return { impact, p, blocked: sealed || state.source.cancelled || state.source.blocked.size > 0 };
}

// Private preparation for the authorized finance workflow. Never return the other case's facts.
export async function correctionImpact(ctx: DeliveryContext, user: CrmActor, request: Request) {
  const access = await scope(ctx, user, request, request);
  return (await impactState(ctx, request, access, null)).impact.digest;
}

export async function ensureReversible(
  ctx: DeliveryContext,
  req: Request,
  state: Awaited<ReturnType<typeof impactState>>,
) {
  const { p, blocked } = state;
  if (req.change.kind === "amend-evidence") return;
  if (req.change.kind === "reverse") {
    const n = BigInt(req.change.amountMinor);
    if (n !== p.principal && n > p.unallocated) return fail(409);
  }
  const { rows } =
    await ctx.query(sql`SELECT 1 FROM finance_adjustment_blocks WHERE root_id=${p.rootID}
 UNION ALL SELECT 1 FROM delivery_closures WHERE service_case_id=${req.caseID}
 UNION ALL SELECT 1 FROM delivery_arrangements a JOIN delivery_items i ON i.id=a.item_id
 WHERE i.service_case_id=${req.caseID} AND a.phase IN ('in-progress','delivered')
 UNION ALL SELECT 1 FROM delivery_decisions WHERE service_case_id=${req.caseID} AND choice='accept' LIMIT 1`);
  if (blocked || rows.length) return fail(409);
}

export async function verifyEvidence(ctx: DeliveryContext, request: Request, impact: Impact) {
  const { change, evidence } = request;
  const replacement = change.kind === "amend-evidence" ? change.replacement : null;
  const owner = change.kind === "reassign" ? change.targetCaseID : request.caseID;
  const { rows } =
    await ctx.query(sql`SELECT original.settlement,original.source,b.customer_id,e.settlement AS proof,n.settlement AS replacement
 FROM finance_payment_roots r JOIN finance_payment_evidence original ON original.reference=r.evidence
 JOIN finance_term_bindings b ON b.terms_id=${impact.targetTermsID ?? impact.termsID}
 JOIN finance_payment_evidence e ON e.reference=${evidence.reference} AND e.content_digest=${evidence.contentDigest}
 AND e.case_id=${owner} AND e.source=${evidence.source} AND e.customer_id IS NULL
 LEFT JOIN finance_payment_evidence n ON n.reference=${replacement?.reference ?? null} AND n.case_id=${owner}
 AND n.content_digest=${replacement?.contentDigest ?? null} AND n.source=original.source AND n.reference<>original.reference
 WHERE r.id=${impact.rootID} AND e.source=original.source AND e.reference<>original.reference`);
  const row = rows[0];
  if (
    !row ||
    !same(row.proof, {
      originalEventID: request.originalEventID,
      transaction: row.settlement,
      customerID: row.customer_id,
      change,
    }) ||
    (replacement && (replacement.source !== row.source || !same(row.replacement, row.settlement)))
  )
    return fail(409);
}

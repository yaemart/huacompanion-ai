import { parseFinance } from "../../lib/finance/protocol";
import { recordTermEvent, verifyTermEvent, type Proposal } from "./term-receipts";
import { createHash, createHmac } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import { digestTerms, digestCommand } from "../../lib/finance/digest";
import { parseTerms, type Terms, type DraftPlan } from "../../lib/finance/terms";
import { quoteV3Record, quoteV3Digest } from "../../lib/quote-v3-contract";
import { validateQuoteV3PrivateBundle } from "../../lib/quote-v3-protocol";
import type { QuoteV3Stored, QuoteV3LineIntent } from "../../lib/quote-v3-types";
import { readQuoteV3Stored } from "../business/quote-v3-storage";
import { requiresTerms } from "./terms-scope";
import { deliveryContext, type DeliveryContext } from "../delivery/resource-transaction";
import { fail } from "./receipts";
import { assertFinanceOwner } from "./storage";
import { prepareFinanceWrite } from "./transaction";

function seal(ctx: DeliveryContext, ...parts: unknown[]) {
  return createHmac("sha256", ctx.p.secret)
    .update(JSON.stringify(["finance-terms-v1", ...parts]))
    .digest("hex");
}

function joint(
  q: QuoteV3Stored,
  digest: string,
  version: number,
  previous: string | null,
  proposal?: Proposal,
) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "finance-joint-v1",
        "quote-v3",
        "finance-terms-v1",
        q.serviceCase,
        q.id,
        q.revision,
        q.contractFingerprint,
        digest,
        q.expiresAt,
        version,
        version - 1,
        previous,
        ...(proposal ? ["supplement", digestCommand(proposal)] : []),
      ]),
    )
    .digest("hex");
}

function checkedPlan(value: unknown) {
  try {
    return parseTerms(value);
  } catch {
    return fail(409);
  }
}

async function match(ctx: DeliveryContext, q: QuoteV3Stored, plan: Terms) {
  const { rows } = await ctx.query(
    sql`SELECT quote_v3_evidence_state(${q.id}) s,created_by_id FROM service_quotes WHERE id=${q.id}`,
  );
  const state = quoteV3Record(rows[0].s);
  const bundle = validateQuoteV3PrivateBundle({
    quote: q,
    teamID: state.teamID,
    lines: state.lines,
  });
  if (
    plan.caseID !== q.serviceCase ||
    plan.quoteID !== q.id ||
    plan.quoteRevision !== q.revision ||
    plan.contractFingerprint !== q.contractFingerprint ||
    plan.effectiveFingerprint !== q.contractFingerprint ||
    plan.currency !== q.currency ||
    plan.totalMinor !== q.totalMinor ||
    plan.lines.length !== q.lines.length
  )
    return fail(409);
  for (const [i, line] of q.lines.entries()) {
    const row = plan.lines[i];
    const ref = bundle.lines[i].reference;
    const payee = ref.responsibilitySources.payee;
    const beneficiary = ref.collectionBeneficiary;
    if (
      row.sourceVersion !== q.revision ||
      row.lineId !== line.lineId ||
      row.amountMinor !== line.unitMinor * line.quantity ||
      row.direction !== line.paymentArrangement.kind ||
      row.payee.kind !== payee.kind ||
      (row.payee.kind === "provider" && (!("id" in payee) || row.payee.id !== payee.id)) ||
      (row.beneficiary?.id ?? null) !== (beneficiary && "id" in beneficiary ? beneficiary.id : null)
    )
      return fail(409);
  }
  return { teamID: bundle.teamID, creator: Number(rows[0].created_by_id) };
}

async function latest(ctx: DeliveryContext, caseID: number) {
  const { rows } =
    await ctx.query(sql`SELECT id,version,joint_digest FROM finance_terms WHERE case_id=${caseID}
    ORDER BY version DESC LIMIT 1`);
  return rows[0];
}

export async function freezeTerms(
  ctx: DeliveryContext,
  quote: QuoteV3Stored,
  terms: Terms,
): Promise<string> {
  await prepareFinanceWrite(ctx);
  const q = await readQuoteV3Stored(ctx.p, ctx.req, quote.id);
  if (!isDeepStrictEqual(q, quote)) return fail(409);
  const plan = checkedPlan(terms);
  const { creator, teamID } = await match(ctx, q, plan);
  const prior = await latest(ctx, q.serviceCase);
  const version = Number(prior?.version ?? 0) + 1;
  const digest = digestTerms(plan);
  const binding = joint(q, digest, version, prior ? quoteV3Digest(prior.joint_digest) : null);
  const signature = seal(ctx, "freeze", binding, creator, teamID);
  const { rows } =
    await ctx.query(sql`INSERT INTO finance_terms(case_id,quote_id,version,previous_id,plan,terms_digest,joint_digest,seal)
    SELECT ${q.serviceCase},${q.id},${version},${prior?.id ?? null},${JSON.stringify(plan)}::jsonb,${digest},${binding},${signature}
    FROM service_quotes WHERE id=${q.id} AND status='draft' AND (review_status IS NULL OR review_status::text='unsubmitted')
    AND NOT EXISTS(SELECT 1 FROM finance_terms WHERE quote_id=${q.id})
    AND NOT EXISTS(SELECT 1 FROM service_quotes WHERE service_case_id=${q.serviceCase} AND revision>${q.revision}) RETURNING id`);
  if (!rows.length) return fail(409);
  await assertFinanceOwner(ctx);
  return binding;
}

export async function attachPaymentPlan(
  p: Payload,
  req: PayloadRequest,
  q: QuoteV3Stored,
  source: QuoteV3LineIntent[],
  draft?: DraftPlan,
) {
  if (!(await requiresTerms(p, req, q.serviceCase))) {
    if (draft) return fail(409);
    return;
  }
  if (!draft || draft.lines.length !== source.length) return fail(409);
  const ctx = await deliveryContext(p, req);
  await assertFinanceOwner(ctx);
  if (draft.previousVersion !== Number((await latest(ctx, q.serviceCase))?.version ?? 0))
    return fail(409);
  const lines = draft.lines.map(({ clientLineKey, ...row }, i) => {
    if (source[i].clientLineKey !== clientLineKey) return fail(409);
    return { ...row, lineId: q.lines[i].lineId, sourceVersion: q.revision };
  });
  return freezeTerms(ctx, q, {
    protocol: "finance-terms-v1",
    caseID: q.serviceCase,
    quoteID: q.id,
    quoteRevision: q.revision,
    currency: q.currency,
    totalMinor: q.totalMinor,
    contractFingerprint: q.contractFingerprint,
    effectiveFingerprint: q.contractFingerprint,
    lines,
  });
}

export async function freezeSupplement(ctx: DeliveryContext, q: QuoteV3Stored, cmd: Proposal) {
  await prepareFinanceWrite(ctx);
  const plan = checkedPlan(cmd.terms);
  const { creator, teamID } = await match(ctx, q, plan);
  const prior = await latest(ctx, q.serviceCase);
  if (Number(prior?.version ?? 0) !== cmd.previousVersion) return fail(409);
  const version = cmd.previousVersion + 1;
  const digest = digestTerms(plan);
  const binding = joint(q, digest, version, prior ? quoteV3Digest(prior.joint_digest) : null, cmd);
  await requireLiveTerms(ctx, cmd.expiresAt);
  const { rows } =
    await ctx.query(sql`INSERT INTO finance_terms(case_id,quote_id,version,previous_id,plan,terms_digest,joint_digest,seal)
    VALUES(${q.serviceCase},${q.id},${version},${prior?.id ?? null},${JSON.stringify(plan)}::jsonb,${digest},${binding},${seal(ctx, "freeze", binding, creator, teamID)}) RETURNING id`);
  const id = Number(rows[0].id);
  const event = await recordTermEvent(ctx, cmd, id, version, binding);
  await ctx.query(
    sql`INSERT INTO finance_supplements(terms_id,event_id,command) VALUES(${id},${event},${JSON.stringify(cmd)}::jsonb)`,
  );
  return frozenTerms(ctx, q.serviceCase, id);
}

export async function frozenTerms(ctx: DeliveryContext, caseID: number, id?: number) {
  await assertFinanceOwner(ctx);
  const { rows } =
    await ctx.query(sql`SELECT t.*,prev.joint_digest previous,s.command,s.event_id FROM finance_terms t
    LEFT JOIN finance_supplements s ON s.terms_id=t.id
    LEFT JOIN finance_terms prev ON prev.id=t.previous_id WHERE t.case_id=${caseID}
    ${id === undefined ? sql`` : sql`AND t.id=${id}`} ORDER BY t.version DESC LIMIT 1`);
  const row = rows[0];
  if (!row) return fail(409);
  const q = await readQuoteV3Stored(ctx.p, ctx.req, Number(row.quote_id));
  const plan = parseTerms(row.plan);
  const { creator, teamID } = await match(ctx, q, plan);
  const version = Number(row.version);
  const digest = digestTerms(plan);
  const proposal = row.command === null ? undefined : parseFinance(row.command);
  if (
    proposal &&
    (proposal.action !== "submit-terms" ||
      digestTerms(proposal.terms) !== digest ||
      proposal.previousVersion !== version - 1)
  )
    return fail(503);
  const binding = joint(
    q,
    digest,
    version,
    row.previous === null ? null : quoteV3Digest(row.previous),
    proposal,
  );
  if (
    caseID !== q.serviceCase ||
    row.terms_digest !== digest ||
    row.joint_digest !== binding ||
    row.seal !== seal(ctx, "freeze", binding, creator, teamID)
  )
    return fail(503);
  if (proposal)
    await verifyTermEvent(ctx, proposal, Number(row.id), version, binding, Number(row.event_id));
  return { ctx, id: Number(row.id), q, plan, version, digest, binding, creator, teamID, proposal };
}
export type Frozen = Awaited<ReturnType<typeof frozenTerms>>;

export async function requireLiveTerms(ctx: DeliveryContext, expiresAt: string) {
  const { rows } = await ctx.query(sql`SELECT clock_timestamp()<${expiresAt}::timestamptz AS live`);
  if (rows[0]?.live !== true || Date.parse(expiresAt) <= Date.now()) return fail(409);
}

export async function checkJointIntent(
  p: Payload,
  req: PayloadRequest,
  q: QuoteV3Stored,
  binding?: string,
) {
  if (!(await requiresTerms(p, req, q.serviceCase))) {
    if (binding) return fail(409);
    return null;
  }
  if (!binding) return fail(409);
  const t = await frozenTerms(await deliveryContext(p, req), q.serviceCase);
  await requireLiveTerms(t.ctx, q.expiresAt);
  if (q.id !== t.q.id || t.binding !== binding) return fail(409);
  return t;
}

export async function recordTermsReview(t: Frozen, reviewer: number, event: number) {
  const { ctx, id, q, binding } = t;
  await prepareFinanceWrite(ctx);
  await ctx.query(sql`INSERT INTO finance_term_reviews(terms_id,quote_id,review_event_id,reviewer_id,seal)
    VALUES(${id},${q.id},${event},${reviewer},${seal(ctx, "review", binding, event, reviewer)})`);
  await assertFinanceOwner(ctx);
}

export async function reviewedTerms(t: Frozen) {
  const { ctx, id, binding } = t;
  const { rows } = await ctx.query(sql`SELECT r.* FROM finance_term_reviews r
    JOIN service_quote_v3_review_proofs p ON p.quote_id=r.quote_id AND p.review_event_id=r.review_event_id AND p.reviewer_id=r.reviewer_id
    JOIN service_quotes q ON q.id=r.quote_id AND q.review_status='approved'
    WHERE r.terms_id=${id} AND p.record->>'decision'='approved'`);
  if (!rows.length) return fail(409);
  const event = Number(rows[0].review_event_id);
  const reviewer = Number(rows[0].reviewer_id);
  if (rows[0].seal !== seal(ctx, "review", binding, event, reviewer)) return fail(503);
  return { ...t, event, reviewer };
}

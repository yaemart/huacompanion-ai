import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import { isManager, relationID } from "../../cms/access";
import { quoteV3Record } from "../../lib/quote-v3-contract";
import { validateQuoteV3PrivateBundle } from "../../lib/quote-v3-protocol";
import { readQuoteV3Stored } from "../business/quote-v3-storage";
import { recheckNativeStaff, type CrmActor } from "../crm/access";
import { deliveryContext, type DeliveryContext } from "../delivery/resource-transaction";
import { requiresTerms } from "./terms-scope";
import { assertFinanceOwner } from "./storage";
import { financePersonID } from "./identity";
import { allowed, staffScope } from "./staff-scope";
import { frozenTerms, reviewedTerms } from "./terms-facts";
import { paymentReviewState } from "./terms";
import { amendedReview } from "./amendment-review";
import { requireBoundGrant } from "./grants";
import { line, fundsScope, visibleInstallments, recheckFundsScope } from "./read";
import { readBalances, type LedgerState } from "./balances";
import { fail } from "./receipts";

async function supplement(ctx: DeliveryContext, quoteID: number, teamID: number) {
  const q = await readQuoteV3Stored(ctx.p, ctx.req, quoteID);
  const result = await ctx.query(sql`SELECT quote_v3_evidence_state(${quoteID}) AS evidence`);
  const state = quoteV3Record(result.rows[0].evidence);
  const bundle = validateQuoteV3PrivateBundle({
    quote: q,
    teamID: state.teamID,
    lines: state.lines,
  });
  if (bundle.teamID !== teamID) return fail(404);
  const lines = q.lines.map((l, i) => {
    const ref = bundle.lines[i].reference;
    const payee = ref.responsibilitySources.payee;
    const beneficiary = ref.collectionBeneficiary;
    if (payee.kind !== "company" && payee.kind !== "provider") return fail(409);
    return {
      lineId: l.lineId,
      sourceVersion: q.revision,
      amountMinor: l.unitMinor * l.quantity,
      currency: q.currency,
      direction: l.paymentArrangement.kind,
      payee:
        payee.kind === "company"
          ? { kind: "company" as const }
          : { kind: "provider" as const, id: "id" in payee ? payee.id : fail(409) },
      beneficiary:
        beneficiary && "id" in beneficiary
          ? { kind: "provider" as const, id: beneficiary.id }
          : null,
    };
  });
  return {
    quoteID,
    quoteRevision: q.revision,
    contractFingerprint: q.contractFingerprint,
    effectiveFingerprint: q.contractFingerprint,
    currency: q.currency,
    totalMinor: q.totalMinor,
    lines,
  };
}

async function review(
  ctx: DeliveryContext,
  caseID: number,
  actorID: number,
  commercial: boolean,
  signed?: LedgerState["source"],
) {
  const base = await frozenTerms(ctx, caseID);
  if (signed && signed.termsID !== base.id) return fail(503);
  const change = signed
    ? (
        await ctx.query(sql`SELECT e.fingerprint FROM delivery_amendment_events e
 WHERE e.service_case_id=${caseID} AND e.status='approved' AND NOT EXISTS(
 SELECT 1 FROM delivery_amendment_events newer WHERE newer.amendment_id=e.amendment_id
 AND newer.id>e.id AND newer.status<>'sent') AND NOT EXISTS(
 SELECT 1 FROM delivery_amendment_actions a WHERE a.amendment_id=e.amendment_id
 AND a.status IN ('confirmed','declined','withdrawn')) ORDER BY e.id DESC LIMIT 1`)
      ).rows[0]
    : undefined;
  const amendment = change
    ? await amendedReview(ctx, caseID, String(change.fingerprint), true)
    : null;
  if (change && !amendment) return fail(503);
  const t = amendment ?? base;
  const effective = amendment ? undefined : signed;
  const plan = effective?.plan ?? t.plan;
  const flags = effective
    ? { approved: true, canApprove: false }
    : amendment
      ? await paymentReviewState(amendment, actorID)
      : commercial
        ? await paymentReviewState(await reviewedTerms(base), actorID)
        : { approved: false, canApprove: false };
  return {
    quoteID: t.q.id,
    version: effective?.version ?? t.version,
    signedAt: effective?.signedAt,
    commercial,
    amendment: !!amendment || !!(effective && effective.versions.length > 1),
    supplement: !!t.proposal,
    expiresAt: amendment?.expiresAt ?? t.proposal?.expiresAt ?? t.q.expiresAt,
    ...flags,
    canApprove: flags.canApprove && (!signed || !!amendment),
    target: effective
      ? undefined
      : {
          objectID: t.id,
          expectedRevision: t.version,
          termsVersion: t.version,
          termsDigest: t.digest,
          effectiveFingerprint: t.plan.effectiveFingerprint,
          jointDigest: t.binding,
        },
    lines: plan.lines.map((l) => ({
      ...l,
      change: amendment
        ? amendment.affected.includes(l.lineId)
          ? "retained"
          : signed?.plan.lines.some((b) => b.lineId === l.lineId)
            ? "unchanged"
            : "new"
        : undefined,
    })),
    pending: amendment?.affected.length ?? 0,
  };
}

// The caller already holds the native case and quotation read transaction.
export async function staffTerms(
  p: Payload,
  req: PayloadRequest,
  user: CrmActor,
  caseID: number,
  teamID: number,
) {
  if (!(await requiresTerms(p, req, caseID))) return;
  const ctx = await deliveryContext(p, req, true);
  await assertFinanceOwner(ctx);
  const actor = await recheckNativeStaff(p, user, req);
  if (relationID(actor.team) !== teamID) return fail(404);
  const { rows } =
    await ctx.query(sql`SELECT c.latest_quote_id,c.accepted_quote_id,i.owner_id,q.review_status,q.status,
 t.version,t.quote_id, EXISTS(SELECT 1 FROM finance_term_bindings b WHERE b.quote_id=c.accepted_quote_id) AS signed
 FROM service_cases c JOIN inquiries i ON i.id=c.inquiry_id
 LEFT JOIN LATERAL (SELECT quote_id,version FROM finance_terms WHERE case_id=c.id ORDER BY version DESC LIMIT 1) t ON true
 LEFT JOIN service_quotes q ON q.id=t.quote_id AND q.service_case_id=c.id
 WHERE c.id=${caseID} AND i.team_id=${teamID}`);
  const row = rows[0];
  if (!row) return fail(404);
  const administration = await staffScope(ctx, user, caseID, teamID);
  const historical =
    row.accepted_quote_id &&
    row.accepted_quote_id === row.latest_quote_id &&
    !row.signed &&
    (!row.quote_id || row.quote_id === row.accepted_quote_id);
  const manager =
    historical && isManager(actor) && (await allowed(() => financePersonID(ctx, actor.id)));
  const original =
    historical && (manager || row.owner_id === actor.id)
      ? await supplement(ctx, Number(row.accepted_quote_id), teamID)
      : undefined;
  const proposal = manager ? original : undefined;
  const scope = row.signed ? await fundsScope(ctx, user, caseID) : null;
  const balances = row.signed ? await readBalances(ctx, caseID) : undefined;
  if (row.signed && balances?.status !== "known") return fail(503);
  const current =
    row.quote_id && (row.status === "draft" || row.quote_id === row.latest_quote_id)
      ? await review(
          ctx,
          caseID,
          actor.id,
          row.review_status === "approved",
          balances?.status === "known" && row.quote_id === row.accepted_quote_id
            ? balances.source
            : undefined,
        )
      : undefined;
  const register: number[] = [];
  if (row.owner_id === actor.id) {
    const payees = new Map(
      (balances?.groups ?? original?.lines ?? []).map((g) => [
        g.payee.kind === "company" ? 0 : g.payee.id,
        g.payee,
      ]),
    );
    for (const [id, payee] of payees) {
      const granted = await allowed(() =>
        requireBoundGrant(ctx, actor.id, {
          teamID,
          caseID,
          capability: "register-payment",
          payee,
        }),
      );
      if (granted) register.push(id);
    }
  }
  const coverage =
    balances && scope
      ? visibleInstallments(balances, scope).map((part) => ({
          ...line(part, balances),
          retainedMinor: String(part.retained),
          pendingMinor: String(part.pendingReview),
        }))
      : [];
  if (scope) await recheckFundsScope(ctx, user, caseID, scope);
  await assertFinanceOwner(ctx);
  return {
    version: Number(row.version ?? 0),
    administration,
    supplement: proposal,
    review: current,
    register,
    currency: balances?.groups[0]?.currency ?? original?.currency,
    coverage,
  };
}
export type StaffTerms = NonNullable<Awaited<ReturnType<typeof staffTerms>>>;

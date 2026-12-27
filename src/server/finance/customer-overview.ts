import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { relationID } from "../../cms/access";
import { quoteConfirmationSession } from "../../lib/customer";
import { CrmError } from "../../lib/crm";
import { digestTerms } from "../../lib/finance/digest";
import { readQuoteV3Stored } from "../business/quote-v3-storage";
import { accessTrack, hasBusinessCapability } from "../customer/access-read";
import { currentQuoteV3Customer, type QuoteV3CustomerPrincipal } from "../customer/quote-v3-auth";
import { customerOwnsInquiry } from "../customer/service";
import { effectiveContract } from "../delivery/effective-contract";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { readBalances, acceptsPayment } from "./balances";
import { refundChoices, refundIntent } from "./customer-refunds";
import { customerTransfers } from "./customer-transfers";
import { requireCustomerGrant, customerGrant } from "./grants";
import { line } from "./read";
import { fail } from "./receipts";
import { allowed } from "./staff-scope";
import { financeStorage } from "./storage";
import { requireApprovedTerms } from "./terms";
import { requiresTerms } from "./terms-scope";

async function access(
  ctx: DeliveryContext,
  principal: QuoteV3CustomerPrincipal,
  caseID: number,
  id: number,
) {
  const { p, req } = ctx;
  const c = await currentQuoteV3Customer(p, principal, req);
  if (c.id !== id) return fail(403);
  const service = await p.findByID({
    collection: "service-cases",
    id: caseID,
    req,
    depth: 0,
    disableErrors: true,
  });
  if (!service || !(await requiresTerms(p, req, caseID))) return fail(404);
  const scoped = (await accessTrack(p, id, req)) === "v1";
  const can = (cap: "view" | "confirm-quote") =>
    hasBusinessCapability(p, id, { kind: "service-case", id: caseID }, cap, req);
  if (scoped) {
    if (!(await can("view"))) return fail(404);
  } else await customerOwnsInquiry(p, c, relationID(service.inquiry), req);
  const grant = async (cap: Parameters<typeof requireCustomerGrant>[3]) =>
    scoped && !!(await allowed(() => requireCustomerGrant(ctx, principal, caseID, cap)));
  const confirm = scoped && (await can("confirm-quote"));
  const read = await grant("view-funds");
  const right = async (cap: "agree-refund" | "request-refund" | "view-funds") =>
    read ? (await allowed(() => customerGrant(ctx, id, caseID, cap)))?.id : undefined;
  return {
    sessionBinding: quoteConfirmationSession(p.secret, {
      id,
      customerSessionID: c.customerSessionID ?? fail(401),
    }),
    revision: service.revision,
    latest: relationID(service.latestQuote),
    stage: service.stage,
    confirm,
    read,
    viewID: await right("view-funds"),
    request: await right("request-refund"),
    agree: await right("agree-refund"),
    hint: await grant("submit-payment-evidence"),
    transfer: confirm && read && (await grant("authorize-transfer")),
  };
}

async function approved(ctx: DeliveryContext, caseID: number, fingerprint: string) {
  try {
    return await requireApprovedTerms(ctx, caseID, fingerprint);
  } catch (e) {
    if (e instanceof CrmError && [403, 404, 409].includes(e.status)) return;
    throw e;
  }
}
export function customerOverview(
  p: Payload,
  principal: QuoteV3CustomerPrincipal,
  caseID: number,
  customerID: number,
) {
  return financeStorage(p, true, async (ctx) => {
    const a = await access(ctx, principal, caseID, customerID);
    const { rows } =
      await ctx.query(sql`SELECT q.id,q.status,EXISTS(SELECT 1 FROM finance_term_bindings b WHERE b.quote_id=q.id) AS signed
FROM service_quotes q WHERE service_case_id=${caseID} AND line_format=3 AND status IN ('sent','accepted') AND sent_at IS NOT NULL ORDER BY id DESC LIMIT 1`);
    if (!rows.length) return fail(404);
    const q = await readQuoteV3Stored(p, ctx.req, Number(rows[0].id));
    if (q.serviceCase !== caseID) return fail(503);
    const state = rows[0].signed ? await readBalances(ctx, caseID) : undefined;
    if (state && state.status !== "known") return fail(503);
    const approval = state ? undefined : await approved(ctx, caseID, q.contractFingerprint);
    const plan = state?.source.plan ?? approval?.terms;
    if (!plan || plan.quoteID !== q.id || plan.contractFingerprint !== q.contractFingerprint)
      return fail(404);
    const active = state ? [...(await effectiveContract(ctx, q)).lines.values()] : [];
    const lines = plan.lines.map((l) => {
      const row = [...active, ...q.lines].find((i) => i.lineId === l.lineId);
      if (!row) return fail(503);
      const {
        lineId,
        amountMinor,
        currency,
        direction,
        purpose,
        publicNote,
        refundTermsVersion,
        prepayment,
        installments,
      } = l;
      return {
        lineId,
        label: row.label,
        payeeName: row.responsibilitySnapshot.payee.name,
        beneficiary: row.paymentArrangement.collection?.beneficiary.name,
        amountMinor,
        currency,
        direction,
        purpose,
        publicNote,
        refundTermsVersion,
        prepayment,
        installments,
        ...(a.hint && state && acceptsPayment(state, l) && { hintPayee: l.payee }),
      };
    });
    // A retained installment can be closed to transfers and still have an outstanding debt.
    const activeParts = new Set(
      plan.lines.flatMap((l) => l.installments.map((i) => i.installmentID)),
    );
    const view = {
      caseID,
      customerID,
      sessionBinding: a.sessionBinding,
      expectedCaseRevision: a.revision,
      quoteID: q.id,
      quoteRevision: q.revision,
      fingerprint: q.contractFingerprint,
      termsVersion: state?.source.version ?? approval!.version,
      signed: !!state,
      lines,
      ...(a.confirm &&
        approval &&
        !approval.supplement &&
        rows[0].status === "sent" &&
        a.latest === q.id &&
        a.stage === "awaiting-confirmation" && {
          joint: { jointDigest: approval.jointDigest, envelopeDigest: approval.envelope },
        }),
      ...(a.confirm &&
        approval?.supplement &&
        rows[0].status === "accepted" && {
          supplement: {
            objectID: approval.id,
            expectedRevision: approval.version,
            termsVersion: approval.version,
            termsDigest: digestTerms(plan),
            effectiveFingerprint: plan.effectiveFingerprint,
            approvalID: approval.approvalEvent,
            envelopeDigest: approval.envelope,
          },
        }),
      ...(state &&
        a.read && {
          coverage: state.installments
            .filter((i) => activeParts.has(i.installmentID))
            .map((i) => line(i, state)),
        }),
      ...(state && a.read && (await refundChoices(ctx, state, customerID, a)).publicView),
      ...(state && a.transfer && { transfers: await customerTransfers(ctx, state, customerID) }),
    };
    if (JSON.stringify(a) !== JSON.stringify(await access(ctx, principal, caseID, customerID)))
      return fail(404);
    return view;
  });
}
export async function customerRefundCommand(
  p: Payload,
  principal: QuoteV3CustomerPrincipal,
  raw: unknown,
) {
  const input = refundIntent(raw);
  const { caseID, expectedCustomerID: id } = input;
  return financeStorage(p, true, async (ctx) => {
    const rights = await access(ctx, principal, caseID, id);
    if (!rights.read || !(input.action === "agree-refund" ? rights.agree : rights.request))
      return fail(403);
    const state = await readBalances(ctx, caseID);
    if (state.status !== "known") return fail(409);
    return (await refundChoices(ctx, state, id, rights)).command(input);
  });
}
export type CustomerFundsView = Awaited<ReturnType<typeof customerOverview>>;

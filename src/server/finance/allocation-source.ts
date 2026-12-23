import type { Part } from "../../lib/finance/coverage";
import { amendmentHistory } from "./amendment-history";
import { sql } from "@payloadcms/db-postgres";
import { digestTerms } from "../../lib/finance/digest";
import { parseTerms } from "../../lib/finance/terms";
import { validateQuoteV3Stored } from "../../lib/quote-v3-contract";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { deliveryEvidence } from "../delivery/pending-evidence";
import { effectiveContract } from "../delivery/effective-contract";
import { nativeDecisions } from "../delivery/decision-evidence";
import { verifyItemizationBinding, verifiedBinding } from "./binding";
import { fail } from "./receipts";
import { checkPayment, parsePayment } from "./payment-receipts";
import { assertFinanceOwner } from "./storage";

export async function allocationSource(ctx: DeliveryContext, caseID: number) {
  await assertFinanceOwner(ctx);
  const { p, req, query } = ctx;
  const c = await p.findByID({ collection: "service-cases", id: caseID, depth: 0, req });
  if (!ctx.readOnly) {
    await query(
      sql`SELECT id FROM service_quotes WHERE service_case_id=${caseID} AND status='accepted' ORDER BY id FOR UPDATE`,
    );
    await query(
      sql`SELECT id FROM delivery_items WHERE service_case_id=${caseID} ORDER BY id FOR UPDATE`,
    );
  }
  const evidence = await deliveryEvidence(p, req, [c]);
  if (evidence.unverifiable.has(caseID) || evidence.states[0]?.state === "needs-review")
    return fail(503);
  const source = evidence.sources.get(caseID);
  if (!source) return null;
  const q = validateQuoteV3Stored(source.quote);
  const effective = await effectiveContract(ctx, q);
  const decisions = await nativeDecisions(ctx, caseID);
  // Each installment lives inside the immutable plan. Its parent row also locks empty buckets.
  const { rows } =
    await query(sql`SELECT t.*,(extract(epoch FROM clock_timestamp())*1000)::bigint ms
 FROM finance_term_bindings b JOIN finance_terms t ON t.id=b.terms_id
 WHERE b.quote_id=${q.id} AND t.case_id=${caseID} ${ctx.readOnly ? sql`` : sql`FOR UPDATE OF t`}`);
  if (!rows.length) {
    await verifyItemizationBinding(ctx, q.id, source.confirmationEventID);
    return null;
  }
  const binding = await verifiedBinding(ctx, q.id, source.confirmationEventID);
  const plan = parseTerms(rows[0].plan);
  const digest = digestTerms(plan);
  if (
    binding.termsID !== rows[0].id ||
    digest !== rows[0].terms_digest ||
    plan.caseID !== caseID ||
    plan.quoteID !== q.id ||
    plan.quoteRevision !== q.revision ||
    plan.contractFingerprint !== q.contractFingerprint
  )
    return fail(503);
  const { versions, closed } = await amendmentHistory(ctx, binding.termsID, {
    plan,
    digest,
    version: Number(rows[0].version),
    signedAt: new Date(binding.signedAt).toISOString(),
  });
  const current = versions.at(-1)!;
  if (
    effective.fingerprint !== current.plan.effectiveFingerprint ||
    effective.totalMinor !== current.plan.totalMinor
  )
    return fail(409);
  const items = new Map<string, number>();
  for (const [id, line] of effective.lines) items.set(line.lineId, id);
  if (source.existing && current.plan.lines.some((line) => !items.has(line.lineId)))
    return fail(503);
  const blocked = new Set(effective.paused);
  for (const [id, d] of decisions) if (d.kind === "dispute" || d.kind === "cancel") blocked.add(id);
  return {
    ...current,
    versions,
    closed,
    termsID: binding.termsID,
    caseRevision: c.revision,
    cancelled: c.stage === "cancelled",
    archived: effective.archived,
    serviceEnds: new Map([...effective.lines].map(([id, line]) => [id, line.serviceWindow.endsAt])),
    replacements: effective.replacements,
    items,
    blocked,

    now: new Date(Number(rows[0].ms)).toISOString(),
  };
}

export async function verifiedPayments(ctx: DeliveryContext, caseID: number) {
  const { query } = ctx;
  if (!ctx.readOnly) {
    await query(sql`SELECT t.id FROM finance_payment_roots t JOIN finance_current_owners a ON a.root_id=t.id
 WHERE a.case_id=${caseID} ORDER BY t.id FOR UPDATE OF t`);
    await query(
      sql`SELECT p.id FROM finance_payments p JOIN finance_current_owners a ON a.payment_id=p.id WHERE a.case_id=${caseID} ORDER BY p.id FOR UPDATE OF p`,
    );
    await query(
      sql`SELECT id FROM finance_allocation_batches WHERE case_id=${caseID} ORDER BY id FOR UPDATE`,
    );
  }
  const { rows } =
    await query(sql`SELECT p.id,p.command,p.event_id,v.command AS review,v.event_id AS review_event,a.root_id,a.terms_id,
 o.case_id AS current_case,o.terms_id AS current_terms,o.move_event
 FROM finance_payments p JOIN finance_payment_reviews v ON v.payment_id=p.id AND v.verified
 LEFT JOIN finance_payment_assignments a ON a.payment_id=p.id LEFT JOIN finance_current_owners o ON o.payment_id=p.id
 WHERE p.case_id=${caseID} OR EXISTS(SELECT 1 FROM finance_adjustments d
 WHERE d.payment_id=p.id AND d.moved AND d.target_case_id=${caseID}) ORDER BY p.id`);
  const payments = [];
  for (const row of rows) {
    const registration = parsePayment(row.command, false);
    const review = parsePayment(row.review, false);
    const id = Number(row.id);
    if (
      registration.action !== "register-payment" ||
      review.action !== "verify-payment" ||
      review.objectID !== id ||
      !row.root_id
    )
      return fail(503);
    await checkPayment(ctx, registration, id, Number(row.event_id));
    await checkPayment(ctx, review, id, Number(row.review_event));

    const { payee, currency, amountMinor } = registration;
    const principal = BigInt(amountMinor);
    payments.push({
      id,
      rootID: Number(row.root_id),
      revision: 2,
      originalEventID: Number(row.review_event),
      events: [Number(row.event_id), Number(row.review_event)],
      evidenceEventID: Number(row.review_event),
      owner: registration.caseID,
      termsID: Number(row.terms_id),
      previousMove: null as number | null,
      reconciliationHold: false,
      pending: null as number | null,
      payerRef: registration.payerRef,
      details: new Map<
        string,
        {
          installmentID: string;
          revision: number;
          amount: bigint;
          moved: bigint;
          outflow: Pick<Part, "R" | "H" | "S" | "J">;
          transferred?: boolean;
        }
      >(),
      surplus: new Map<string, Part>(),
      moved: new Map<string, bigint>(),
      amounts: new Map<string, bigint>(),
      current: {
        caseID: Number(row.current_case),
        termsID: Number(row.current_terms),
        event: row.move_event,
      },
      payee,
      currency,
      principal,
      assigned: 0n,
      unallocated: principal,
    });
  }
  return payments;
}

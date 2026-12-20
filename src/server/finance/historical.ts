import { sql } from "@payloadcms/db-postgres";
import { validateQuoteV3Stored } from "../../lib/quote-v3-contract";
import type { Terms } from "../../lib/finance/terms";
import { deliveryEvidence } from "../delivery/pending-evidence";
import { effectiveContract } from "../delivery/effective-contract";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { fail } from "./receipts";
import { requiresTerms } from "./terms-scope";

// parseTerms normalizes fixed deadlines to UTC ISO instants with millisecond precision.
export function firstFixedDeadline(plan: Terms) {
  let first: string | null = null;
  for (const row of plan.lines) {
    for (const { deadline } of row.installments) {
      if ("at" in deadline && (first === null || deadline.at < first)) first = deadline.at;
    }
  }
  return first;
}

// This path can add timing only. A changed contract needs the amendment workflow.
export async function historicalContract(ctx: DeliveryContext, plan: Terms, revision: number) {
  const { p, req } = ctx;
  const { caseID, quoteID } = plan;
  if (!(await requiresTerms(p, req, caseID))) return fail(409);
  const current =
    await ctx.query(sql`SELECT c.id FROM service_cases c JOIN inquiries i ON c.inquiry_id=i.id
    WHERE c.id=${caseID} AND c.revision=${revision} AND c.accepted_quote_id=${quoteID}
    AND c.latest_quote_id=${quoteID} AND c.stage::text NOT IN ('cancelled','completed')
    FOR UPDATE OF c,i`);
  if (!current.rows.length) return fail(409);
  const quote =
    await ctx.query(sql`SELECT id FROM service_quotes WHERE id=${quoteID} AND service_case_id=${caseID}
    AND status='accepted' AND line_format=3 FOR UPDATE`);
  if (!quote.rows.length) return fail(409);
  const c = await p.findByID({ collection: "service-cases", id: caseID, depth: 0, req });
  const evidence = await deliveryEvidence(p, req, [c]);
  if (evidence.unverifiable.has(caseID)) return fail(503);
  const source = evidence.sources.get(caseID);
  if (!source || source.quote.id !== quoteID) return fail(409);
  const q = validateQuoteV3Stored(source.quote);
  const effective = await effectiveContract(ctx, q);
  if (
    effective.fingerprint !== q.contractFingerprint ||
    effective.fingerprint !== plan.effectiveFingerprint ||
    effective.paused.size ||
    effective.totalMinor !== plan.totalMinor
  )
    return fail(409);
  const unavailable =
    await ctx.query(sql`SELECT 1 FROM finance_term_bindings WHERE quote_id=${quoteID}
    UNION ALL SELECT 1 FROM finance_terms t WHERE t.quote_id=${quoteID} AND NOT EXISTS(SELECT 1 FROM finance_supplements s WHERE s.terms_id=t.id)
    UNION ALL SELECT 1 FROM delivery_closures WHERE service_case_id=${caseID}
    UNION ALL SELECT 1 FROM delivery_decisions WHERE service_case_id=${caseID} AND choice IN ('accept','cancel','dispute')
    UNION ALL SELECT 1 FROM delivery_arrangements a JOIN delivery_items i ON i.id=a.item_id
      WHERE i.service_case_id=${caseID} AND (a.phase='delivered' OR
        (a.phase='paused' AND NOT EXISTS (SELECT 1 FROM delivery_arrangements newer
          WHERE newer.item_id=a.item_id AND newer.revision>a.revision))) LIMIT 1`);
  if (unavailable.rows.length) return fail(409);
  // There is no structured original deposit classification. Never infer one from prose.
  if (plan.lines.some((row) => row.purpose === "deposit")) return fail(409);
  const at = firstFixedDeadline(plan);
  if (at) {
    const { rows } = await ctx.query(sql`SELECT clock_timestamp()<${at}::timestamptz live`);
    if (rows[0].live !== true) return fail(409);
  }
  return { q, confirmation: source.confirmationEventID };
}

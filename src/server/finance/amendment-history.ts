import { assertFinanceOwner } from "./storage";
import { sql } from "@payloadcms/db-postgres";
import { decisionSeal } from "../delivery/decision-transaction";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { parseTerms, type Terms } from "../../lib/finance/terms";
import { digestTerms } from "../../lib/finance/digest";
import { fail } from "./receipts";

export type PlanVersion = { plan: Terms; version: number; digest: string; signedAt: string };
export type Position = {
  lineId: string;
  installmentID: string;
  itemID: number;
  amount: string;
  retained: string;
  pendingReview: string;
  sources: {
    paymentID: number;
    rootID: number;
    revision: number;
    assigned: string;
    retained: string;
  }[];
};
export type AmendmentRecord = {
  plan: Terms;
  previousDigest: string;
  signedAt: string;
  positions: Position[];
  assigned: { lineId: string; itemID: number }[];
};

export async function amendmentSeal(ctx: DeliveryContext, actionID: number, record: string) {
  const { rows } =
    await ctx.query(sql`SELECT jsonb_build_array(to_jsonb(a),to_jsonb(f),r.signature,b.signature,e.signature)::text AS facts
 FROM delivery_amendment_actions a JOIN finance_amendment_approvals f ON f.amendment_id=a.amendment_id AND f.case_id=a.service_case_id
 JOIN finance_term_bindings b ON b.terms_id=f.terms_id JOIN finance_receipts r ON r.event_id=f.event_id
 JOIN delivery_amendment_events e ON e.id=f.review_id AND e.amendment_id=a.amendment_id
 WHERE a.id=${actionID} AND a.status='confirmed' AND e.status='approved'`);
  if (typeof rows[0]?.facts !== "string") return fail(503);
  return decisionSeal(ctx.p, "finance-amendment-binding-v1", [rows[0].facts, record]);
}

// The original binding stays the transaction root. Each confirmed action must have
// exactly one matching sealed successor, including when restoring an older ledger.
export async function amendmentHistory(
  ctx: DeliveryContext,
  termsID: number,
  initial: PlanVersion,
) {
  const versions = [initial];
  const closed = new Map<string, Position>();
  const { rows } =
    await ctx.query(sql`SELECT a.id,a.fingerprint,a.previous_fingerprint,m.version,m.terms_id,m.record,m.signature
 FROM delivery_amendment_actions a LEFT JOIN finance_amendments m ON m.action_id=a.id
 WHERE a.service_case_id=${initial.plan.caseID} AND a.status='confirmed' ORDER BY a.id`);
  for (const row of rows) {
    const prior = versions.at(-1)!;
    if (
      row.terms_id !== termsID ||
      row.version !== prior.version + 1 ||
      row.previous_fingerprint !== prior.plan.effectiveFingerprint ||
      typeof row.record !== "string" ||
      row.signature !== (await amendmentSeal(ctx, Number(row.id), row.record))
    )
      return fail(503);
    const record: AmendmentRecord = JSON.parse(row.record);
    const plan = parseTerms(record.plan);
    if (
      record.previousDigest !== prior.digest ||
      plan.effectiveFingerprint !== row.fingerprint ||
      plan.caseID !== initial.plan.caseID ||
      plan.quoteID !== initial.plan.quoteID
    )
      return fail(503);
    for (const pos of record.positions) {
      if (closed.has(pos.installmentID)) return fail(503);
      closed.set(pos.installmentID, pos);
    }
    versions.push({
      plan,
      digest: digestTerms(plan),
      version: prior.version + 1,
      signedAt: record.signedAt,
    });
  }
  return { versions, closed };
}

export async function verifyAmendmentBinding(ctx: DeliveryContext, actionID: number) {
  await assertFinanceOwner(ctx);
  const { rows } = await ctx.query(
    sql`SELECT record,signature FROM finance_amendments WHERE action_id=${actionID}`,
  );
  const row = rows[0];
  if (
    typeof row?.record !== "string" ||
    row.signature !== (await amendmentSeal(ctx, actionID, row.record))
  )
    return fail(503);
}

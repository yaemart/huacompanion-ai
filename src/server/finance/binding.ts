import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { assertFinanceOwner } from "./storage";
import { fail } from "./receipts";

export type TermsBinding = {
  termsID: number;
  quoteID: number;
  confirmation: number;
  customerID: number;
  key: string;
  financeEvent: number | null;
  envelope: string;
  signedAt: number;
  command: unknown;
};

// Include the immutable receipt and both approval proofs. JSONB canonicalizes stored key order.
// No current expiry or staff grant is used when verifying a previously signed contract.
export async function bindingSignature(ctx: DeliveryContext, b: TermsBinding) {
  await assertFinanceOwner(ctx);
  const { rows } = await ctx.query(sql`SELECT jsonb_build_array(
    t.id,t.case_id,t.quote_id,t.version,t.previous_id,t.plan,t.terms_digest,t.joint_digest,t.seal,
    to_jsonb(v),to_jsonb(a),ar.signature,qr.id,qr.event_id,qr.record,qr.operation_key,qr.customer_id,
    ${b.customerID}::integer,${b.key}::text,${b.signedAt}::bigint,${JSON.stringify(b.command)}::jsonb,
    ${b.financeEvent}::integer,to_jsonb(s),sr.signature,cr.signature)::text AS facts
    FROM finance_terms t JOIN finance_term_reviews v ON v.terms_id=t.id
    JOIN finance_term_approvals a ON a.terms_id=t.id JOIN finance_receipts ar ON ar.event_id=a.event_id
    JOIN service_quote_v3_receipts qr ON qr.quote_id=t.quote_id AND qr.service_case_id=t.case_id
    LEFT JOIN finance_supplements s ON s.terms_id=t.id LEFT JOIN finance_receipts sr ON sr.event_id=s.event_id
    LEFT JOIN finance_receipts cr ON cr.event_id=${b.financeEvent}::integer
    WHERE t.id=${b.termsID} AND t.quote_id=${b.quoteID} AND a.envelope=${b.envelope}
      AND qr.event_id=${b.confirmation} AND qr.record->>'action'='confirm'
      AND ((s.terms_id IS NULL AND ${b.financeEvent}::integer IS NULL AND qr.customer_id=${b.customerID} AND qr.operation_key=${b.key})
        OR (s.terms_id IS NOT NULL AND sr.id IS NOT NULL AND cr.actor_kind='customer' AND cr.actor_id=${b.customerID} AND cr.operation_key=${b.key}))`);
  if (rows.length !== 1 || typeof rows[0].facts !== "string") return fail(503);
  return createHmac("sha256", ctx.p.secret)
    .update("finance-terms-binding-v1\0")
    .update(rows[0].facts)
    .digest("hex");
}

export async function verifiedBinding(ctx: DeliveryContext, quoteID: number, confirmation: number) {
  const { rows } =
    await ctx.query(sql`SELECT b.*,(extract(epoch FROM signed_at)*1000)::bigint ms FROM finance_term_bindings b
    WHERE quote_id=${quoteID} AND confirmation_event=${confirmation}`);
  const row = rows[0];
  if (
    !row ||
    typeof row.signature !== "string" ||
    typeof row.envelope !== "string" ||
    typeof row.operation_key !== "string"
  )
    return fail(503);
  const b = {
    termsID: Number(row.terms_id),
    quoteID,
    confirmation,
    customerID: Number(row.customer_id),
    key: row.operation_key,
    financeEvent: row.finance_event === null ? null : Number(row.finance_event),
    envelope: row.envelope,
    signedAt: Number(row.ms),
    command: row.command,
  };
  if (!timingSafeEqual(Buffer.from(row.signature), Buffer.from(await bindingSignature(ctx, b))))
    return fail(503);
  return b;
}

export async function verifyItemizationBinding(
  ctx: DeliveryContext,
  quoteID: number,
  confirmation: number,
) {
  const { rows } =
    await ctx.query(sql`SELECT EXISTS(SELECT 1 FROM finance_terms t WHERE t.quote_id=${quoteID}
    AND NOT EXISTS(SELECT 1 FROM finance_supplements s WHERE s.terms_id=t.id)) AS joint,
    EXISTS(SELECT 1 FROM finance_term_bindings WHERE quote_id=${quoteID}) AS signed`);
  if (rows[0].joint || rows[0].signed) await verifiedBinding(ctx, quoteID, confirmation);
}

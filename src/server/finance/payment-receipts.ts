import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import { digestCommand, digestReceipt } from "../../lib/finance/digest";
import { parseSafeReceipt, parseFinance, parseCustomerFunds } from "../../lib/finance/protocol";
import type { FinanceCommand, CustomerFundsCommand } from "../../lib/finance/types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { fail } from "./receipts";

export type Hint = Extract<CustomerFundsCommand, { action: "submit-payment-evidence" }>;
export type Registration = Extract<FinanceCommand, { action: "register-payment" }>;
export type Review = Extract<FinanceCommand, { action: "verify-payment" | "reject-payment" }>;
export type PaymentAction = Hint | Registration | Review;
type Context = DeliveryContext;

export function parsePayment(raw: unknown, customer: boolean) {
  const cmd = customer ? parseCustomerFunds(raw) : parseFinance(raw);
  if (
    cmd.action === "submit-payment-evidence" ||
    cmd.action === "register-payment" ||
    cmd.action === "verify-payment" ||
    cmd.action === "reject-payment"
  )
    return cmd;
  return fail(503);
}

export async function paymentEvent(ctx: Context, cmd: PaymentAction) {
  const staff = "expectedActorID" in cmd ? cmd.expectedActorID : null;
  const customer = "expectedCustomerID" in cmd ? cmd.expectedCustomerID : null;
  const digest = digestCommand(cmd);
  const fact = "paymentDigest" in cmd ? cmd.paymentDigest : digest;
  const { rows } =
    await ctx.query(sql`INSERT INTO finance_events(actor_kind,actor_id,staff_id,customer_id,operation_key,action,input_digest,fact_digest)
    VALUES(${staff ? "staff" : "customer"},${staff ?? customer},${staff},${customer},${cmd.operationKey},${cmd.action},${digest},${fact}) RETURNING id`);
  return Number(rows[0].id);
}

// Registration stays verifiable after review. Only the review seal includes the final attribution.
async function sealed(ctx: Context, cmd: PaymentAction, id: number, event: number) {
  const review = "paymentDigest" in cmd;
  const result = parseSafeReceipt({
    action: cmd.action,
    operationKey: cmd.operationKey,
    objectID: id,
    revision: review ? 2 : 1,
    resultCode: cmd.action === "reject-payment" ? "rejected" : "recorded",
  });
  const { rows } =
    await ctx.query(sql`SELECT jsonb_build_array(to_jsonb(p),to_jsonb(e),to_jsonb(r),to_jsonb(t),to_jsonb(a),to_jsonb(b))::text AS facts
    FROM finance_payments p JOIN finance_payment_evidence e ON e.reference=p.evidence
    LEFT JOIN finance_payment_reviews r ON r.payment_id=p.id AND r.event_id=${event}
    LEFT JOIN finance_payment_roots t ON t.payment_id=r.payment_id
    LEFT JOIN finance_payment_assignments a ON a.root_id=t.id
    LEFT JOIN finance_payment_evidence b ON b.reference=t.evidence
    WHERE p.id=${id} AND p.case_id=${cmd.caseID}
      AND ${review ? sql`r.event_id=${event}` : sql`p.event_id=${event}`}
      AND (a.root_id IS NOT NULL)=${cmd.action === "verify-payment"}`);
  if (typeof rows[0]?.facts !== "string") return fail(503);
  const fact = review ? cmd.paymentDigest : digestCommand(cmd);
  const signature = createHmac("sha256", ctx.p.secret)
    .update(
      JSON.stringify([
        "finance-payment-v1",
        event,
        digestReceipt(cmd, result, fact),
        rows[0].facts,
      ]),
    )
    .digest("hex");
  return { result, signature, fact };
}

export async function completePayment(ctx: Context, cmd: PaymentAction, id: number, event: number) {
  const { result, signature } = await sealed(ctx, cmd, id, event);
  await ctx.query(sql`INSERT INTO finance_receipts(actor_kind,actor_id,operation_key,action,input_digest,fact_digest,event_id,object_id,revision,result_code,signature)
    SELECT actor_kind,actor_id,operation_key,action,input_digest,fact_digest,id,${id},${result.revision},${result.resultCode},${signature}
    FROM finance_events WHERE id=${event}`);
  return result;
}

export async function checkPayment(ctx: Context, cmd: PaymentAction, id: number, event: number) {
  const { result, signature, fact } = await sealed(ctx, cmd, id, event);
  const staff = "expectedActorID" in cmd;
  const { rows } =
    await ctx.query(sql`SELECT signature FROM finance_receipts WHERE event_id=${event} AND object_id=${id}
    AND revision=${result.revision} AND result_code=${result.resultCode} AND operation_key=${cmd.operationKey}
    AND action=${cmd.action} AND actor_kind=${staff ? "staff" : "customer"}
    AND actor_id=${staff ? cmd.expectedActorID : cmd.expectedCustomerID} AND input_digest=${digestCommand(cmd)} AND fact_digest=${fact}`);
  if (
    typeof rows[0]?.signature !== "string" ||
    !timingSafeEqual(Buffer.from(signature), Buffer.from(rows[0].signature))
  )
    return fail(503);
  return result;
}

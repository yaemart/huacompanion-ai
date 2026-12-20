import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import { digestCommand, digestReceipt } from "../../lib/finance/digest";
import { financeReceipt, parseFinance } from "../../lib/finance/protocol";
import type { Allocate } from "../../lib/finance/types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { fail } from "./receipts";

export function allocationCommand(raw: unknown) {
  const cmd = parseFinance(raw);
  if (cmd.action !== "allocate") return fail(503);
  return cmd;
}

// Seal the original item links (possibly null), not the later itemization projection.
// Include both payment receipts and the signed plan to prevent cross-version substitution.
async function seal(ctx: DeliveryContext, cmd: Allocate, event: number) {
  const result = financeReceipt({
    action: cmd.action,
    operationKey: cmd.operationKey,
    objectID: cmd.objectID,
    revision: cmd.expectedRevision + 1,
    resultCode: "recorded",
  });
  const { rows } =
    await ctx.query(sql`SELECT jsonb_build_array(to_jsonb(b),d.details,s.signature,pr.signature,vr.signature)::text AS body
 FROM finance_allocation_batches b
 JOIN finance_term_bindings s ON s.terms_id=b.terms_id
 JOIN finance_payments p ON p.id=b.payment_id
 JOIN finance_payment_reviews v ON v.payment_id=p.id AND v.verified
 JOIN finance_receipts pr ON pr.event_id=p.event_id
 JOIN finance_receipts vr ON vr.event_id=v.event_id
 CROSS JOIN LATERAL (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.ordinal) details FROM finance_allocations a WHERE a.batch_id=b.id) d
 WHERE b.event_id=${event} AND b.case_id=${cmd.caseID} AND b.payment_id=${cmd.objectID}
 AND b.payment_revision=${result.revision} AND b.batch_key=${cmd.batchKey} AND jsonb_array_length(d.details)=${cmd.entries.length}`);
  if (typeof rows[0]?.body !== "string") return fail(503);
  const signature = createHmac("sha256", ctx.p.secret)
    .update(
      JSON.stringify([
        "finance-allocation-v1",
        event,
        digestReceipt(cmd, result, cmd.termsDigest),
        rows[0].body,
      ]),
    )
    .digest("hex");
  return { result, signature };
}

export async function verifyAllocation(ctx: DeliveryContext, cmd: Allocate, event: number) {
  const { result, signature } = await seal(ctx, cmd, event);
  const { rows } =
    await ctx.query(sql`SELECT signature FROM finance_receipts WHERE event_id=${event} AND object_id=${cmd.objectID}
 AND revision=${result.revision} AND result_code='recorded' AND operation_key=${cmd.operationKey}
 AND action='allocate' AND actor_kind='staff' AND actor_id=${cmd.expectedActorID}
 AND input_digest=${digestCommand(cmd)} AND fact_digest=${cmd.termsDigest}`);
  const stored = rows[0]?.signature;
  if (typeof stored !== "string" || !timingSafeEqual(Buffer.from(signature), Buffer.from(stored)))
    return fail(503);
  return result;
}

export async function recordAllocation(
  ctx: DeliveryContext,
  cmd: Allocate,
  termsID: number,
  rootID: number,
  items: (number | null)[],
) {
  const actor = cmd.expectedActorID;
  const events =
    await ctx.query(sql`INSERT INTO finance_events(actor_kind,actor_id,staff_id,operation_key,action,input_digest,fact_digest)
 VALUES('staff',${actor},${actor},${cmd.operationKey},'allocate',${digestCommand(cmd)},${cmd.termsDigest}) RETURNING id`);
  const event = Number(events.rows[0].id);
  const { rows } =
    await ctx.query(sql`INSERT INTO finance_allocation_batches(batch_key,root_id,payment_id,case_id,terms_id,payment_revision,event_id,command)
 VALUES(${cmd.batchKey},${rootID},${cmd.objectID},${cmd.caseID},${termsID},${cmd.expectedRevision + 1},${event},${JSON.stringify(cmd)}::jsonb)
 ON CONFLICT DO NOTHING RETURNING id`);
  if (!rows.length) return fail(409);
  for (const [i, e] of cmd.entries.entries()) {
    const detail =
      await ctx.query(sql`INSERT INTO finance_allocations(batch_id,source_detail_id,ordinal,item_id,line_id,installment_id,amount_minor)
 VALUES(${rows[0].id},${e.sourceDetailID},${i + 1},${items[i]},${e.lineId},${e.installmentID},${e.amountMinor})
 ON CONFLICT DO NOTHING RETURNING ordinal`);
    if (!detail.rows.length) return fail(409);
  }
  const { result, signature } = await seal(ctx, cmd, event);
  await ctx.query(sql`INSERT INTO finance_receipts(actor_kind,actor_id,operation_key,action,input_digest,fact_digest,event_id,object_id,revision,result_code,signature)
 SELECT actor_kind,actor_id,operation_key,action,input_digest,fact_digest,id,${cmd.objectID},${result.revision},'recorded',${signature}
 FROM finance_events WHERE id=${event}`);
  return result;
}

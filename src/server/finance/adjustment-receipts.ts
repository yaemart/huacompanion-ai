import { createHash, timingSafeEqual } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import { digestCommand } from "../../lib/finance/digest";
import { parseFinance, financeReceipt } from "../../lib/finance/protocol";
import type { Correction } from "../../lib/finance/types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { fail, signFinanceReceipt } from "./receipts";

export type Request = Extract<Correction, { action: "request-correction" }>;
export type Review = Extract<Correction, { action: "review-correction" }>;
export type Impact = {
  rootID: number;
  termsID: number;
  targetTermsID: number | null;
  previousMove: number | null;
  digest: string;
  grants: number[];
};

export function correctionCommand(raw: unknown) {
  const cmd = parseFinance(raw);
  if (cmd.action !== "request-correction" && cmd.action !== "review-correction") return fail(503);
  return cmd;
}

function receipt(cmd: Correction) {
  return financeReceipt({
    action: cmd.action,
    operationKey: cmd.operationKey,
    objectID: cmd.objectID,
    revision: cmd.expectedRevision + 1,
    resultCode:
      cmd.action === "review-correction" && cmd.decision === "reject" ? "rejected" : "recorded",
  });
}

// Only immutable facts enter the seal. Subsequent moves and grants must not change old receipts.
async function facts(ctx: DeliveryContext, event: number) {
  const { rows } =
    await ctx.query(sql`SELECT jsonb_build_array(to_jsonb(d),a.audit,to_jsonb(e),to_jsonb(n),
   source.signature,target.signature,prior.signature,v.signature)::text AS body
 FROM finance_adjustments d JOIN finance_term_bindings source ON source.terms_id=d.terms_id
 LEFT JOIN finance_term_bindings target ON target.terms_id=d.target_terms_id
 LEFT JOIN finance_receipts prior ON prior.event_id=d.request_event
 JOIN finance_payment_reviews p ON p.payment_id=d.payment_id AND p.verified
 JOIN finance_receipts v ON v.event_id=p.event_id
 LEFT JOIN finance_payment_evidence e ON e.reference=d.evidence
 LEFT JOIN finance_payment_evidence n ON n.reference=d.replacement
 CROSS JOIN LATERAL (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.case_id) audit FROM finance_adjustment_audits x WHERE x.event_id=d.event_id) a
 WHERE d.event_id=${event} AND jsonb_array_length(a.audit)=CASE WHEN d.target_case_id IS NULL THEN 1 ELSE 2 END`);
  if (typeof rows[0]?.body !== "string") return fail(503);
  return createHash("sha256").update("finance-adjustment-v1\0").update(rows[0].body).digest("hex");
}

export async function checkedAdjustment(ctx: DeliveryContext, event: number) {
  const { rows } =
    await ctx.query(sql`SELECT d.*,r.signature,r.input_digest,r.fact_digest FROM finance_adjustments d
 JOIN finance_receipts r ON r.event_id=d.event_id AND r.object_id=d.payment_id AND r.revision=d.revision
 AND r.actor_kind='staff' AND r.actor_id=(d.command->>'expectedActorID')::integer AND r.operation_key=d.command->>'operationKey'
 AND r.action=d.command->>'action' AND r.result_code=CASE WHEN d.command->>'decision'='reject' THEN 'rejected' ELSE 'recorded' END
 WHERE d.event_id=${event}`);
  const row = rows[0];
  if (!row || typeof row.signature !== "string") return fail(503);
  const cmd = correctionCommand(row.command);
  const result = receipt(cmd);
  const fact = await facts(ctx, event);
  if (
    row.input_digest !== digestCommand(cmd) ||
    row.fact_digest !== (row.snapshot as Impact).digest ||
    !timingSafeEqual(
      Buffer.from(row.signature),
      Buffer.from(signFinanceReceipt(ctx, cmd, result, fact, event)),
    )
  )
    return fail(503);
  return {
    cmd,
    result,
    snapshot: row.snapshot as Impact,
    requestEvent: row.request_event === null ? null : Number(row.request_event),
    event,
  };
}

export async function recordAdjustment(
  ctx: DeliveryContext,
  cmd: Correction,
  request: Request,
  impact: Impact,
  prior: number | null,
) {
  const actor = cmd.expectedActorID;
  const result = receipt(cmd);
  const input = digestCommand(cmd);
  const { rootID, termsID, targetTermsID, previousMove } = impact;
  const change = request.change;
  const target = change.kind === "reassign" ? change.targetCaseID : null;
  const approved = cmd.action === "review-correction" && cmd.decision === "approve";
  // Event and receipt use the same impact digest; the signature additionally seals all written rows.
  const events =
    await ctx.query(sql`INSERT INTO finance_events(actor_kind,actor_id,staff_id,operation_key,action,input_digest,fact_digest)
 VALUES('staff',${actor},${actor},${cmd.operationKey},${cmd.action},${input},${impact.digest}) RETURNING id`);
  const event = Number(events.rows[0].id);
  const { rows } = await ctx.query(sql`INSERT INTO finance_adjustments
 (event_id,root_id,payment_id,revision,case_id,terms_id,target_case_id,target_terms_id,command,snapshot,request_event,evidence,replacement,previous_move,moved)
 VALUES(${event},${rootID},${cmd.objectID},${result.revision},${cmd.caseID},${termsID},${target},${targetTermsID},
 ${JSON.stringify(cmd)}::jsonb,${JSON.stringify(impact)}::jsonb,${prior},${prior ? null : request.evidence.reference},
 ${!prior && change.kind === "amend-evidence" ? change.replacement.reference : null},${previousMove},${approved && target !== null})
 ON CONFLICT DO NOTHING RETURNING event_id`);
  if (!rows.length) return fail(409);
  const effect = !prior
    ? "frozen"
    : !approved
      ? "rejected"
      : target
        ? "released"
        : change.kind === "reverse"
          ? "reversed"
          : "amended";
  await ctx.query(
    sql`INSERT INTO finance_adjustment_audits(event_id,case_id,effect) VALUES(${event},${cmd.caseID},${effect})`,
  );
  if (target)
    await ctx.query(sql`INSERT INTO finance_adjustment_audits(event_id,case_id,effect)
 VALUES(${event},${target},${approved ? "received" : effect})`);
  const fact = await facts(ctx, event);
  const signature = signFinanceReceipt(ctx, cmd, result, fact, event);
  await ctx.query(sql`INSERT INTO finance_receipts(actor_kind,actor_id,operation_key,action,input_digest,fact_digest,event_id,object_id,revision,result_code,signature)
 SELECT actor_kind,actor_id,operation_key,action,input_digest,fact_digest,id,${cmd.objectID},${result.revision},${result.resultCode},${signature}
 FROM finance_events WHERE id=${event}`);
  return result;
}

import { outflowActions } from "../../lib/finance/outflow-protocol";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { CrmError } from "../../lib/crm";
import { digestCommand, digestReceipt } from "../../lib/finance/digest";
import { parseFinance, financeReceipt } from "../../lib/finance/protocol";
import type { FinanceCommand, FinanceReceipt } from "../../lib/finance/types";

export type GrantCommand = Extract<FinanceCommand, { grantRevision: number }>;
export function fail(status: number): never {
  throw new CrmError(
    status === 404
      ? "资金记录不可用"
      : status === 403
        ? "未获资金授权"
        : status === 409
          ? "资金版本或原键不一致"
          : "资金证明不可用",
    status,
  );
}
// Locate only the authenticated actor's event. A missing journal for an
// outflow event cannot be interpreted as a legacy receipt or a fresh request.
export async function outflowSource(
  ctx: DeliveryContext,
  kind: "staff" | "customer",
  actorID: number,
  key: string,
  writing: boolean,
) {
  const { rows } =
    await ctx.query(sql`SELECT e.id,e.action,e.input_digest,o.case_id FROM finance_events e
 LEFT JOIN finance_outflows o ON o.event_id=e.id
 WHERE e.actor_kind=${kind} AND e.actor_id=${actorID} AND e.operation_key=${key}`);
  const event = rows[0];
  if (!event) return null;
  if (!outflowActions.includes(String(event.action))) {
    if (event.case_id != null) return fail(503);
    if (writing) return fail(409);
    return null;
  }
  if (!event.case_id || rows.length !== 1) return fail(503);
  return { caseID: Number(event.case_id), eventID: Number(event.id), digest: event.input_digest };
}
// A key is shared across commands for one authenticated actor, never across actors.
export async function rejectOtherAction(
  ctx: DeliveryContext,
  kind: "staff" | "customer",
  id: number,
  key: string,
  action: string,
) {
  const { rows } = await ctx.query(sql`SELECT 1 FROM finance_events
    WHERE actor_kind=${kind} AND actor_id=${id} AND operation_key=${key} AND action<>${action}`);
  if (rows.length) return fail(409);
}
export function grantCommand(cmd: FinanceCommand) {
  if (!("grantRevision" in cmd)) return fail(503);
  return cmd;
}

async function facts(ctx: DeliveryContext, id: number) {
  // JSONB has deterministic key order. Only time-zone-independent fields are projected.
  const { rows } =
    await ctx.query(sql`SELECT jsonb_build_array(to_jsonb(g),b.staff_id,b.person_id,b.roster_ref,b.bound_by_id,
   a.person_id,a.roster_ref)::text AS body FROM finance_grants g LEFT JOIN finance_staff_bindings b ON b.id=g.binding_id
   JOIN finance_roster a ON a.staff_id=g.actor_id WHERE g.id=${id}`);
  if (typeof rows[0]?.body !== "string") return fail(503);
  return createHash("sha256").update("finance-grant-v1\0").update(rows[0].body).digest("hex");
}

export function signFinanceReceipt(
  ctx: DeliveryContext,
  cmd: FinanceCommand,
  result: FinanceReceipt,
  fact: string,
  eventID: number,
) {
  return createHmac("sha256", ctx.p.secret)
    .update(
      JSON.stringify([
        "finance-v1/staff",
        cmd.expectedActorID,
        eventID,
        digestReceipt(cmd, result, fact),
      ]),
    )
    .digest("hex");
}

export async function recordGrant(ctx: DeliveryContext, cmd: GrantCommand, id: number) {
  const input = digestCommand(cmd);
  const fact = await facts(ctx, id);
  const result = financeReceipt({
    action: cmd.action,
    operationKey: cmd.operationKey,
    objectID: "grantID" in cmd ? cmd.grantID : id,
    revision: cmd.grantRevision + 1,
    resultCode: "grantID" in cmd ? "revoked" : "recorded",
  });
  const actor = cmd.expectedActorID;
  const { rows } =
    await ctx.query(sql`INSERT INTO finance_events(actor_kind,actor_id,staff_id,operation_key,action,input_digest,fact_digest)
 VALUES('staff',${actor},${actor},${cmd.operationKey},${cmd.action},${input},${fact}) RETURNING id`);
  const eventID = Number(rows[0].id);
  await ctx.query(
    sql`INSERT INTO finance_grant_audits(grant_id,actor_id,event_id) VALUES(${id},${actor},${eventID})`,
  );
  await ctx.query(sql`INSERT INTO finance_receipts(actor_kind,actor_id,operation_key,action,input_digest,fact_digest,event_id,object_id,revision,result_code,signature)
 VALUES('staff',${actor},${cmd.operationKey},${cmd.action},${input},${fact},${eventID},${result.objectID},
 ${result.revision},${result.resultCode},${signFinanceReceipt(ctx, cmd, result, fact, eventID)})`);
  return result;
}

export async function verifyGrant(ctx: DeliveryContext, id: number) {
  const { rows } =
    await ctx.query(sql`SELECT g.command,g.view_sources,g.team_id,g.provider_id,r.*,e.staff_id,
    EXISTS(SELECT 1 FROM finance_grants v WHERE v.revokes=g.id) AS revoked,
    coalesce((g.command->>'startsAt')::timestamptz<=clock_timestamp(),true) AS started,
    coalesce((g.command->>'expiresAt')::timestamptz>clock_timestamp(),true) AS unexpired
   FROM finance_grants g JOIN finance_grant_audits a ON a.grant_id=g.id
   JOIN finance_events e ON e.id=a.event_id JOIN finance_receipts r ON r.event_id=e.id WHERE g.id=${id}`);
  const row = rows[0];
  if (!row) return fail(503);
  const cmd = grantCommand(parseFinance(row.command));
  const result = financeReceipt({
    action: row.action,
    operationKey: row.operation_key,
    objectID: row.object_id,
    revision: Number(row.revision),
    resultCode: row.result_code,
  });
  const fact = await facts(ctx, id);
  if (
    row.staff_id !== cmd.expectedActorID ||
    row.fact_digest !== fact ||
    row.input_digest !== digestCommand(cmd) ||
    typeof row.signature !== "string" ||
    !timingSafeEqual(
      Buffer.from(row.signature),
      Buffer.from(signFinanceReceipt(ctx, cmd, result, fact, Number(row.event_id))),
    )
  )
    return fail(503);
  return {
    cmd,
    result,
    team: Number(row.team_id),
    provider: row.provider_id,
    sources: row.view_sources as number[],
    readable: row.unexpired === true && row.revoked === false,
    active: row.started === true && row.unexpired === true && row.revoked === false,
  };
}

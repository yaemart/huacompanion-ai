import { verifyDay } from "./day-receipts";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { relationID } from "../../cms/access";
import { digestCommand } from "../../lib/finance/digest";
import { financeReceipt, parseFinance } from "../../lib/finance/protocol";
import type { Reconcile, FinanceReceipt } from "../../lib/finance/types";
import { recheckNativeStaff, type CrmActor } from "../crm/access";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { readBalances } from "./balances";
import { dailyReport, hash, scopeKey, type Day } from "./daily-report";
import { requireStaffGrant } from "./grants";
import { fail, signFinanceReceipt } from "./receipts";
import { withTermReceipt } from "./term-receipts";

export async function dayGrant(ctx: DeliveryContext, user: CrmActor, caseID: number, day: Day) {
  const actor = await recheckNativeStaff(ctx.p, user, ctx.req);
  const teamID = relationID(actor.team);
  if (!teamID) return fail(404);
  return requireStaffGrant(ctx, user, {
    teamID,
    caseID,
    capability: "reconcile",
    payee: day.payee,
  });
}
async function authorize(ctx: DeliveryContext, user: CrmActor, cmd: Reconcile) {
  if ((await dayGrant(ctx, user, cmd.caseID, cmd)).id !== cmd.expectedActorID) return fail(403);
}
export async function existingDay(
  ctx: DeliveryContext,
  user: CrmActor,
  key: string,
  input?: Reconcile,
) {
  if (input) await authorize(ctx, user, input);
  const actor = await recheckNativeStaff(ctx.p, user, ctx.req);
  const { rows } =
    await ctx.query(sql`SELECT e.id,e.reconciliation_case_id,e.operation_key,e.action,e.input_digest,e.fact_digest,b.*,r.signature,r.revision,r.object_id,r.result_code
 FROM finance_events e LEFT JOIN finance_reconciliations b ON b.event_id=e.id
 LEFT JOIN finance_receipts r ON r.event_id=e.id
 WHERE e.actor_kind='staff' AND e.actor_id=${actor.id} AND e.operation_key=${key}`);
  const row = rows[0];
  if (!row) return null;
  if (row.action !== "reconcile") return input ? fail(409) : null;
  const cmd = parseFinance(row.command);
  if (cmd.action !== "reconcile") return fail(503);
  await authorize(ctx, user, cmd);
  if (input && digestCommand(input) !== digestCommand(cmd)) return fail(409);
  return verifyDay(ctx, row, cmd);
}
export async function reconcile(
  ctx: DeliveryContext & { user: CrmActor },
  cmd: Reconcile,
): Promise<FinanceReceipt> {
  if (ctx.readOnly) return fail(503);
  await authorize(ctx, ctx.user, cmd);
  const state = await readBalances(ctx, cmd.caseID);
  if (state.status !== "known" || state.source.caseRevision !== cmd.expectedCaseRevision)
    return fail(409);
  const day = await dailyReport(ctx, cmd.caseID, cmd, state);
  if (day.sourceDigest !== cmd.sourceDigest || day.cutoffEventID !== cmd.cutoffEventID)
    return fail(409);
  const scope = scopeKey(cmd.caseID, cmd);
  const previous = day.previous?.eventID ?? null;
  const version = (day.previous?.revision ?? 0) + 1;
  const actor = cmd.expectedActorID;
  const dueAt = new Date(Date.parse(state.source.now) + 86400000).toISOString();
  const report = JSON.stringify({ ...day, review: { scope, version, ownerID: actor, dueAt } });
  const input = digestCommand(cmd);
  const fact = hash([scope, day.statementID, previous, report, dueAt]);
  const { rows } =
    await ctx.query(sql`INSERT INTO finance_events(actor_kind,actor_id,staff_id,operation_key,action,input_digest,fact_digest,reconciliation_case_id)
 VALUES('staff',${actor},${actor},${cmd.operationKey},'reconcile',${input},${fact},${cmd.caseID}) RETURNING id`);
  const id = Number(rows[0].id);
  const result = financeReceipt({
    action: cmd.action,
    operationKey: cmd.operationKey,
    objectID: id,
    revision: version,
    resultCode: "recorded",
  });
  const signature = signFinanceReceipt(ctx, cmd, result, fact, id);
  await ctx.query(sql`INSERT INTO finance_reconciliations(event_id,statement_id,scope,version,previous,command,report,reviewer,due_at)
 VALUES(${id},${day.statementID},${scope},${version},${previous},${JSON.stringify(cmd)}::jsonb,${report},${actor},${dueAt})`);
  await ctx.query(sql`INSERT INTO finance_receipts(actor_kind,actor_id,operation_key,action,input_digest,fact_digest,event_id,object_id,revision,result_code,signature)
 VALUES('staff',${actor},${cmd.operationKey},'reconcile',${input},${fact},${id},${id},${version},'recorded',${signature})`);
  await authorize(ctx, ctx.user, cmd);
  return result;
}
export function submitDay(p: Payload, user: CrmActor, cmd: Reconcile) {
  return withTermReceipt(
    p,
    (ctx) => existingDay(ctx, user, cmd.operationKey, cmd),
    (ctx) => reconcile({ ...ctx, user }, cmd),
  );
}

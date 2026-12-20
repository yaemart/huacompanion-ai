import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { relationID } from "../../cms/access";
import { digestCommand } from "../../lib/finance/digest";
import type { Allocate, FinanceReceipt } from "../../lib/finance/types";
import { recheckNativeStaff, type CrmActor } from "../crm/access";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { allocationCommand, recordAllocation, verifyAllocation } from "./allocation-receipts";
import { applyBatch, readBalances } from "./balances";
import { requireStaffGrant } from "./grants";
import { fail } from "./receipts";
import { withTermReceipt as withReceipt } from "./term-receipts";

async function authorize(ctx: DeliveryContext, user: CrmActor, cmd: Allocate) {
  const actor = await recheckNativeStaff(ctx.p, user, ctx.req);
  if (actor.id !== cmd.expectedActorID) return fail(403);
  const teamID = relationID(actor.team);
  if (!teamID) return fail(404);
  return requireStaffGrant(ctx, user, {
    teamID,
    caseID: cmd.caseID,
    payee: cmd.entries[0].payee,
    capability: "allocate",
  });
}

export async function existingAllocation(
  ctx: DeliveryContext,
  user: CrmActor,
  key: string,
  input?: Allocate,
) {
  // Check the requested scope before disclosing a collision with another action.
  const actor = input
    ? await authorize(ctx, user, input)
    : await recheckNativeStaff(ctx.p, user, ctx.req);
  const { rows } = await ctx.query(sql`SELECT e.id,e.action,b.command FROM finance_events e
 LEFT JOIN finance_allocation_batches b ON b.event_id=e.id
 WHERE e.actor_kind='staff' AND e.actor_id=${actor.id} AND e.operation_key=${key}`);
  const row = rows[0];
  if (!row) return null;
  if (row.action !== "allocate") return input ? fail(409) : null;
  const cmd = allocationCommand(row.command);
  await authorize(ctx, user, cmd);
  if (input && digestCommand(input) !== digestCommand(cmd)) return fail(409);
  return verifyAllocation(ctx, cmd, Number(row.id));
}

export async function allocate(
  ctx: DeliveryContext & { user: CrmActor },
  cmd: Allocate,
): Promise<FinanceReceipt> {
  if (ctx.readOnly) return fail(503);
  await authorize(ctx, ctx.user, cmd);
  const state = await readBalances(ctx, cmd.caseID);
  if (state.status === "unknown") return fail(409);
  const { rootID, items } = applyBatch(state, cmd);
  await authorize(ctx, ctx.user, cmd);
  return recordAllocation(ctx, cmd, state.source.termsID, rootID, items);
}

export function submitAllocation(p: Payload, user: CrmActor, cmd: Allocate) {
  return withReceipt(
    p,
    (ctx) => existingAllocation(ctx, user, cmd.operationKey, cmd),
    (ctx) => allocate({ ...ctx, user }, cmd),
  );
}

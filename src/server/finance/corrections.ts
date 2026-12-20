import { isDeepStrictEqual as same } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { relationID } from "../../cms/access";
import { digestCommand } from "../../lib/finance/digest";
import type { Correction, FinanceReceipt } from "../../lib/finance/types";
import { recheckNativeStaff, type CrmActor } from "../crm/access";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { reviewPayees } from "./grants";
import { fail } from "./receipts";
import {
  checkedAdjustment,
  recordAdjustment,
  type Request,
  type Review,
} from "./adjustment-receipts";
import { scope, impactState, ensureReversible, verifyEvidence } from "./correction-scope";
import { withTermReceipt as withReceipt } from "./term-receipts";

async function requested(ctx: DeliveryContext, user: CrmActor, review: Review) {
  const actor = await recheckNativeStaff(ctx.p, user, ctx.req);
  if (actor.id !== review.expectedActorID) return fail(403);
  const teamID = relationID(actor.team);
  if (!teamID) return fail(404);
  const allowed = await reviewPayees(ctx, user, teamID, review.caseID, review.action);
  const { rows } = await ctx.query(sql`SELECT d.event_id FROM finance_adjustments d
 JOIN finance_payments p ON p.id=d.payment_id JOIN finance_events e ON e.id=d.event_id
 WHERE d.case_id=${review.caseID} AND d.payment_id=${review.objectID} AND d.request_event IS NULL
 AND e.input_digest=${review.requestDigest} AND p.team_id=${teamID}
 AND coalesce((p.command->'payee'->>'id')::integer,0)=ANY(${"{" + allowed.join(",") + "}"}::integer[])`);
  if (rows.length !== 1) return fail(404);
  return requestByEvent(ctx, Number(rows[0].event_id));
}

async function requestByEvent(ctx: DeliveryContext, event: number) {
  const prior = await checkedAdjustment(ctx, event);
  if (prior.cmd.action !== "request-correction") return fail(503);
  return { ...prior, cmd: prior.cmd };
}

export async function existingCorrection(
  ctx: DeliveryContext,
  user: CrmActor,
  key: string,
  input?: Correction,
) {
  const actor = await recheckNativeStaff(ctx.p, user, ctx.req);
  if (input) {
    const req =
      input.action === "request-correction" ? input : (await requested(ctx, user, input)).cmd;
    await scope({ ...ctx, readOnly: true }, user, input, req);
  }
  const { rows } = await ctx.query(
    sql`SELECT id,action FROM finance_events WHERE actor_kind='staff' AND actor_id=${actor.id} AND operation_key=${key}`,
  );
  const row = rows[0];
  if (!row) return null;
  if (row.action !== "request-correction" && row.action !== "review-correction")
    return input ? fail(409) : null;
  const { cmd, result, requestEvent } = await checkedAdjustment(ctx, Number(row.id));
  const request =
    cmd.action === "request-correction" ? cmd : (await requestByEvent(ctx, requestEvent!)).cmd;
  await scope(ctx, user, cmd, request);
  if (input && digestCommand(input) !== digestCommand(cmd)) return fail(409);
  return result;
}

async function submit(ctx: DeliveryContext, user: CrmActor, cmd: Request) {
  const access = await scope(ctx, user, cmd, cmd);
  const { impact } = await impactState(ctx, cmd, access, null);
  if (impact.digest !== cmd.impactDigest) return fail(409);
  await verifyEvidence(ctx, cmd, impact);
  const final = await scope(ctx, user, cmd, cmd);
  if (!same(final.grants, impact.grants)) return fail(409);
  return recordAdjustment(ctx, cmd, cmd, impact, null);
}

async function review(ctx: DeliveryContext, user: CrmActor, cmd: Review) {
  const { cmd: request, event, snapshot, result } = await requested(ctx, user, cmd);
  const approval = cmd.decision === "approve";
  const access = await scope(ctx, user, cmd, request, approval);
  if (cmd.expectedRevision !== result.revision || digestCommand(request) !== cmd.requestDigest)
    return fail(409);
  const { rows } =
    await ctx.query(sql`SELECT c.revision FROM service_cases c WHERE c.id=${cmd.caseID}
 AND NOT EXISTS(SELECT 1 FROM finance_adjustments d WHERE d.request_event=${event})`);
  if (Number(rows[0]?.revision) !== cmd.expectedCaseRevision) return fail(409);
  if (approval) {
    const state = await impactState(ctx, request, access, event);
    if (!same(state.impact, snapshot)) return fail(409);
    await verifyEvidence(ctx, request, snapshot);
    await ensureReversible(ctx, request, state);
  }
  // A separate authorized reviewer can dismiss a stale request without moving money.
  const final = await scope(ctx, user, cmd, request, approval);
  if (approval && !same(final.grants, snapshot.grants)) return fail(409);
  return recordAdjustment(ctx, cmd, request, snapshot, event);
}

export async function correctPayment(
  ctx: DeliveryContext & { user: CrmActor },
  cmd: Correction,
): Promise<FinanceReceipt> {
  if (ctx.readOnly) return fail(503);
  return cmd.action === "request-correction"
    ? submit(ctx, ctx.user, cmd)
    : review(ctx, ctx.user, cmd);
}

export function submitCorrection(p: Payload, user: CrmActor, cmd: Correction) {
  return withReceipt(
    p,
    (ctx) => existingCorrection(ctx, user, cmd.operationKey, cmd),
    (ctx) => correctPayment({ ...ctx, user }, cmd),
  );
}

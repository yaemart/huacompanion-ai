import { sql } from "@payloadcms/db-postgres";
import { isDeepStrictEqual as same } from "node:util";
import { digestOutflow } from "../../lib/finance/digest";
import type { OutflowCommand } from "../../lib/finance/types";
import { decisionSeal } from "../delivery/decision-transaction";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { requireBoundGrant } from "./grants";
import type { OutflowScope } from "./outflow-access";
import { signedOutflows, type SignedOutflow } from "./outflow-history";
import { appendOutflow } from "./outflow-journal";
import { fail } from "./receipts";
import { collection, type RemittanceCommand } from "./remittances";
import { project } from "./settlement-position";

type Intent = Extract<OutflowCommand, { action: "propose-settlement" | "approve-settlement" }>;

async function clock(ctx: DeliveryContext) {
  const { rows } = await ctx.query(sql`SELECT extract(epoch FROM clock_timestamp())*1000 AS ms`);
  return new Date(Number(rows[0].ms)).toISOString();
}

// Internal, case-scoped view. No customer or provider route exposes this journal.
export async function settlementPosition(ctx: DeliveryContext, caseID: number, payableID: number) {
  const rows = await signedOutflows(ctx, caseID);
  const { source, state } = project(rows, payableID, await clock(ctx));
  if (source.cmd.basis.kind === "remittance" && state.available) {
    const { free } = await collection(ctx, source.cmd);
    if (free < state.available) state.available = free;
  } else if (state.refundPending) state.available = 0n;
  return state;
}

async function validate(
  ctx: DeliveryContext,
  rows: SignedOutflow[],
  cmd: Intent,
  since?: number,
  starting?: number,
) {
  const now = await clock(ctx);
  let deadline = cmd.expiresAt;
  if (now >= deadline) return fail(409);
  for (const e of [...cmd.entries].sort((a, b) => a.payableID - b.payableID)) {
    const { source, state, changedAt, held, paused } = project(rows, e.payableID, now);
    const p = source.cmd;
    if (
      !source.approval ||
      p.dueAt > now ||
      p.beneficiaryRef !== cmd.beneficiaryRef ||
      p.currency !== e.currency ||
      (starting === undefined && e.payableRevision !== state.payableRevision) ||
      (since !== undefined && changedAt > since)
    )
      return fail(409);
    if (starting === undefined) {
      if (
        e.allocationRevision !== state.allocationRevision ||
        BigInt(e.amountMinor) > state.available
      )
        return fail(409);
    } else if (!held.has(starting) || paused.has(starting) || state.recovery > 0n) return fail(409);
    if (p.basis.kind === "remittance") {
      // Approval already contributes J. Check the live mandate at start without charging J twice.
      const live = await collection(ctx, p);
      if (
        live.destinationRef !== cmd.destinationRef ||
        live.allocationRevision !== e.allocationRevision ||
        (starting === undefined && BigInt(e.amountMinor) > live.free)
      )
        return fail(409);
      if (live.validUntil < deadline) deadline = live.validUntil;
    } else if (state.refundPending) return fail(409);
  }
  return deadline;
}

export async function approveSettlement(
  ctx: DeliveryContext,
  scope: OutflowScope,
  cmd: RemittanceCommand,
) {
  if (ctx.readOnly || scope.payee.kind !== "company") return fail(403);
  const { caseID } = cmd;
  const rows = await signedOutflows(ctx, caseID);
  const prior = rows.findLast((r) => r.objectID === cmd.objectID);
  const fact = decisionSeal(ctx.p, "settlement-v1", [digestOutflow(cmd)]);
  if (cmd.action === "cancel-outflow") {
    const h = cmd.hold;
    if (
      prior?.cmd.action !== "approve-settlement" ||
      h.kind !== "settlement" ||
      h.approvalID !== prior.event ||
      h.holdKey !== prior.cmd.operationKey ||
      h.holdRevision !== 1
    )
      return fail(409);
    return appendOutflow(ctx, scope, cmd, prior, fact, {}, async () => {});
  }
  if (cmd.action === "approve-settlement") {
    if (
      prior?.cmd.action !== "propose-settlement" ||
      prior.input !== cmd.proposalDigest ||
      prior.cmd.destinationRef !== cmd.destinationRef ||
      prior.cmd.expiresAt !== cmd.expiresAt ||
      !same(prior.cmd.entries, cmd.entries)
    )
      return fail(409);
    await requireBoundGrant(
      ctx,
      prior.cmd.expectedActorID,
      { ...scope, capability: "propose-settlement" },
      scope.actorID,
    );
  }
  const deadline = await validate(ctx, rows, cmd, prior?.event);
  const { beneficiaryRef, destinationRef, entries } = cmd;
  const total = entries.reduce((sum, e) => sum + e.amountMinor, 0);
  return appendOutflow(
    ctx,
    scope,
    cmd,
    prior,
    fact,
    {},
    async (event) => {
      await ctx.query(sql`INSERT INTO finance_settlements(event_id,case_id,beneficiary,destination_ref,currency,amount_minor)
 VALUES(${event},${caseID},${beneficiaryRef},${destinationRef},${entries[0].currency},${total})`);
      for (const e of [...entries].sort((a, b) => a.payableID - b.payableID)) {
        await ctx.query(sql`INSERT INTO finance_settlement_allocations(event_id,case_id,beneficiary,currency,amount_minor,payable_id,allocation_revision)
 VALUES(${event},${caseID},${beneficiaryRef},${e.currency},${e.amountMinor},${e.payableID},${e.allocationRevision})`);
      }
    },
    deadline,
  );
}

export async function settlementChain(
  ctx: DeliveryContext,
  scope: OutflowScope,
  cmd: Extract<OutflowCommand, { attemptKey: string }>,
) {
  const rows = await signedOutflows(ctx, cmd.caseID);
  const chain = rows.filter((r) => r.objectID === cmd.objectID);
  const approval = chain.find((r) => r.event === cmd.hold.approvalID);
  if (
    approval?.cmd.action !== "approve-settlement" ||
    cmd.hold.holdKey !== approval.cmd.operationKey ||
    cmd.hold.holdRevision !== 1
  )
    return fail(409);
  const latest = chain.at(-1) ?? fail(409);
  const steps = chain.filter((r) => r.event > approval.event);
  if (cmd.action !== "start-outflow") return { latest, steps, source: undefined };
  if (steps.length) return fail(409);
  await requireBoundGrant(
    ctx,
    approval.cmd.expectedActorID,
    { ...scope, capability: "approve-settlement" },
    scope.actorID,
  );
  const deadline = await validate(ctx, rows, approval.cmd, approval.event, approval.event);
  return { latest, steps, source: undefined, deadline };
}

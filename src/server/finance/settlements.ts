import { dayRestrictions } from "./day-receipts";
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
import { serviceBasis } from "./service-evidence";
import { nativeDecisions } from "../delivery/decision-evidence";

type Intent = Extract<OutflowCommand, { action: "propose-settlement" | "approve-settlement" }>;

async function clock(ctx: DeliveryContext) {
  const { rows } = await ctx.query(sql`SELECT extract(epoch FROM clock_timestamp())*1000 AS ms`);
  return new Date(Number(rows[0].ms)).toISOString();
}

// Live acceptance blocks new work. Pin the delivery decision sequence and
// any later overlapping appeal so a cleared dispute cannot revive old work.
async function serviceReview(
  ctx: DeliveryContext,
  rows: SignedOutflow[],
  source: ReturnType<typeof project>["source"],
) {
  const { basis: b, caseID, basisDigest } = source.cmd;
  if (b.kind !== "service") return fail(409);
  const item = source.proposal.facts.service?.item_id ?? fail(503);
  const live = await serviceBasis(ctx, item, b.segmentKey);
  if (live.status !== "verified" || live.fields.basisDigest !== basisDigest) return;
  const original = live.evidence.proof;
  const dispute = rows.findLast(
    ({ cmd: c }) =>
      c.action === "record-service-evidence" &&
      c.itemKey === b.itemKey &&
      c.proof.dispute === "open" &&
      c.proof.from < original.to &&
      original.from < c.proof.to,
  );
  const sequence = (await nativeDecisions(ctx, caseID)).get(item)?.sequence ?? 0;
  return { item, sequence, appeal: dispute?.event ?? 0 };
}

// Internal, case-scoped view. No customer or provider route exposes this journal.
export async function settlementPosition(ctx: DeliveryContext, caseID: number, payableID: number) {
  const rows = await signedOutflows(ctx, caseID);
  const { source, state } = project(rows, payableID, await clock(ctx));
  if (source.cmd.basis.kind === "remittance" && state.available) {
    const { free } = await collection(ctx, source.cmd, "view");
    if (free < state.available) state.available = free;
  } else if (state.refundPending) state.available = 0n;
  if (
    source.cmd.basis.kind === "service" &&
    state.available &&
    !(await serviceReview(ctx, rows, source))
  )
    state.available = 0n;
  if ((await dayRestrictions(ctx, caseID)).payables.has(payableID)) state.available = 0n;
  return state;
}

export async function validateSettlement(
  ctx: DeliveryContext,
  rows: SignedOutflow[],
  cmd: Intent,
  since?: number,
  starting?: number,
) {
  const now = await clock(ctx);
  let deadline = cmd.expiresAt;
  let account: { channel: string; merchantAccountID: number } | undefined;
  const reviews = [];
  const { payables } = await dayRestrictions(ctx, cmd.caseID);
  if (now >= deadline) return fail(409);
  for (const e of [...cmd.entries].sort((a, b) => a.payableID - b.payableID)) {
    const { source, state, changedAt, reservedAt, held, paused } = project(rows, e.payableID, now);
    const p = source.cmd;
    if (
      payables.has(e.payableID) ||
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
        (since !== undefined && reservedAt > since) ||
        e.allocationRevision !== state.allocationRevision ||
        BigInt(e.amountMinor) > state.available
      )
        return fail(409);
    } else if (!held.has(starting) || paused.has(starting) || state.recovery > 0n) return fail(409);
    if (p.basis.kind === "remittance") {
      // Approval already contributes J. Check the live mandate at start without charging J twice.
      const live = await collection(ctx, p);
      if (account && !same(account, live.account)) return fail(409);
      account = live.account;
      if (
        live.destinationRef !== cmd.destinationRef ||
        live.allocationRevision !== e.allocationRevision ||
        (starting === undefined && BigInt(e.amountMinor) > live.free)
      )
        return fail(409);
      if (live.validUntil < deadline) deadline = live.validUntil;
    } else if (state.refundPending) return fail(409);
    if (p.basis.kind === "service")
      reviews.push((await serviceReview(ctx, rows, source)) ?? fail(409));
  }
  const serviceReviews = reviews.length ? reviews : undefined;
  if (
    since !== undefined &&
    !same(rows.find((r) => r.event === since)?.serviceReviews, serviceReviews)
  )
    return fail(409);
  return { deadline, serviceReviews };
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
  const { deadline, serviceReviews } = await validateSettlement(ctx, rows, cmd, prior?.event);
  const { beneficiaryRef, destinationRef, entries } = cmd;
  const total = entries.reduce((sum, e) => sum + e.amountMinor, 0);
  return appendOutflow(
    ctx,
    scope,
    cmd,
    prior,
    fact,
    { serviceReviews },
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
  cmd: Pick<
    Extract<OutflowCommand, { attemptKey: string }>,
    "action" | "caseID" | "objectID" | "hold"
  >,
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
  const { deadline } = await validateSettlement(
    ctx,
    rows,
    approval.cmd,
    approval.event,
    approval.event,
  );
  return { latest, steps, source: undefined, deadline };
}

import { liveCommission } from "./commission-adjustments";
import { isDeepStrictEqual as same } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import { digestOutflow } from "../../lib/finance/digest";
import type { OutflowCommand } from "../../lib/finance/types";
import { decisionSeal } from "../delivery/decision-transaction";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { readBalances } from "./balances";
import { requireBoundGrant } from "./grants";
import type { OutflowScope } from "./outflow-access";
import { appendOutflow } from "./outflow-journal";
import { fail } from "./receipts";
import { recheckRefundStart } from "./refund-basis";
import { settlementChain } from "./settlements";
import { refundHoldChain } from "./refund-holds";
import { consentRights } from "./refund-plan";
import { postRefund, refundEvidence, refundImpact } from "./refund-verification";

export type AttemptCommand = Extract<OutflowCommand, { attemptKey: string }>;
type Start = Extract<AttemptCommand, { action: "start-outflow" }>;
type Resolution = Exclude<AttemptCommand, Start>;

export async function startable(
  ctx: DeliveryContext,
  scope: OutflowScope,
  cmd: Pick<
    Start,
    "caseID" | "objectID" | "expectedRevision" | "hold" | "termsDigest" | "effectiveFingerprint"
  >,
) {
  const { latest, steps, plan, approverID, source } = await refundHoldChain(ctx, cmd);
  const { caseID, termsDigest, effectiveFingerprint } = cmd;
  const { basis } = plan;
  if (
    steps.length ||
    basis.termsDigest !== termsDigest ||
    basis.fingerprint !== effectiveFingerprint ||
    !same(plan.rights, await consentRights(ctx, basis.customerID, caseID))
  )
    return fail(409);
  await requireBoundGrant(ctx, approverID, {
    caseID,
    teamID: scope.teamID,
    payee: scope.payee,
    capability: "approve-refund",
  });
  const ledger = await readBalances(ctx, caseID);
  if (ledger.status !== "known") return fail(503);
  const fee = plan.review?.assessment.items.find((i) => i.origin === source.origin) ?? fail(503);
  await recheckRefundStart(
    ctx,
    ledger,
    basis,
    source,
    BigInt(fee.retainedMinor) + BigInt(fee.nonRefundableFeeMinor),
  );
  return latest;
}

// Only the durable start grants a processing slot. Never call a channel here.
export async function startAttempt(ctx: DeliveryContext, scope: OutflowScope, cmd: Start) {
  const { latest, deadline } =
    cmd.hold.kind === "settlement"
      ? await settlementChain(ctx, scope, cmd)
      : { latest: await startable(ctx, scope, cmd), deadline: undefined };
  const { hold: h, caseID, attemptKey } = cmd;
  const now = await ctx.query(sql`SELECT extract(epoch FROM clock_timestamp())*1000 AS ms`);
  const metadata = { startedAt: new Date(Number(now.rows[0].ms)).toISOString() };
  const fact = decisionSeal(ctx.p, "attempt-v1", [digestOutflow(cmd), metadata]);
  return appendOutflow(
    ctx,
    scope,
    cmd,
    latest,
    fact,
    metadata,
    async (event) => {
      const { rows } =
        await ctx.query(sql`INSERT INTO finance_outflow_attempts(event_id,case_id,attempt_key,hold_key,approval_id,currency,amount_minor)
 VALUES(${event},${caseID},${attemptKey},${h.holdKey},${h.approvalID},${h.currency},${h.amountMinor}) ON CONFLICT DO NOTHING RETURNING event_id`);
      if (!rows.length) return fail(409);
    },
    deadline,
  );
}

export async function resolveAttempt(ctx: DeliveryContext, scope: OutflowScope, cmd: Resolution) {
  const { latest, steps, source } =
    cmd.hold.kind === "settlement"
      ? await settlementChain(ctx, scope, cmd)
      : await refundHoldChain(ctx, cmd);
  const first = steps[0];
  const last = steps.at(-1);
  if (
    first?.cmd.action !== "start-outflow" ||
    typeof first.startedAt !== "string" ||
    first.cmd.attemptKey !== cmd.attemptKey ||
    !same(first.cmd.hold, cmd.hold) ||
    !last
  )
    return fail(409);
  if (cmd.action === "verify-outflow") {
    const record = last.cmd;
    if (
      record.action !== "record-outflow" ||
      last.input !== cmd.recordDigest ||
      record.reference !== cmd.reference ||
      record.occurredAt !== cmd.occurredAt ||
      record.channel !== cmd.channel ||
      record.merchantAccountID !== cmd.merchantAccountID ||
      !same(record.evidence, cmd.evidence)
    )
      return fail(409);
  } else if (
    last.cmd.action !== "start-outflow" &&
    (last.cmd.action !== "mark-outflow-unknown" || cmd.action === "mark-outflow-unknown")
  )
    return fail(409);

  // An already initiated payment must still be reconcilable after a dispute.
  const ref =
    cmd.action === "mark-outflow-unknown"
      ? null
      : await refundEvidence(ctx, scope, cmd, first.startedAt);
  const metadata: { refundImpact?: ReturnType<typeof refundImpact> } = {};
  if (cmd.action === "verify-outflow" && source) {
    const state = await readBalances(ctx, cmd.caseID);
    if (state.status !== "known") return fail(503);
    const entry = source.entry;
    const purpose =
      entry.kind === "overpayment"
        ? "overpayment"
        : (state.installments.find((i) => i.installmentID === entry.installmentID)?.purpose ??
          fail(503));
    metadata.refundImpact = refundImpact(cmd, purpose);
  }
  const fact = decisionSeal(ctx.p, "attempt-v1", [digestOutflow(cmd), metadata]);
  const commission =
    metadata.refundImpact?.kind === "revenue" ? await liveCommission(ctx, cmd) : undefined;
  return appendOutflow(ctx, scope, cmd, latest, fact, metadata, async (event) => {
    if (cmd.action === "verify-outflow")
      await postRefund(ctx, cmd, event, ref ?? fail(503), commission);
  });
}

import { sql } from "@payloadcms/db-postgres";
import { isDeepStrictEqual as same } from "node:util";
import { commissionDelta } from "../../lib/finance/commission";
import { digestOutflow } from "../../lib/finance/digest";
import { commissionAgreement } from "../../lib/finance/outflow-protocol";
import type { OutflowCommand } from "../../lib/finance/types";
import { readQuoteV3Stored } from "../business/quote-v3-storage";
import { decisionSeal } from "../delivery/decision-transaction";
import { effectiveContract } from "../delivery/effective-contract";
import { workHistory } from "../delivery/execution";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { type LedgerState, readBalances } from "./balances";
import {
  approvedCommissions,
  position,
  postCommission,
  replayCommission,
} from "./commission-adjustments";
import { requireBoundGrant } from "./grants";
import type { OutflowScope } from "./outflow-access";
import { signedOutflows, type ServiceAmount } from "./outflow-history";
import { appendOutflow } from "./outflow-journal";
import { fail } from "./receipts";

type Payable = Extract<OutflowCommand, { action: "propose-payable" | "approve-payable" }>;

type Plan = LedgerState["source"]["plan"];
function eligible(plan: Plan) {
  return plan.lines
    .filter(
      (l) =>
        l.amountMinor > 0 &&
        l.purpose === "service" &&
        l.direction === "pay-hua" &&
        l.payee.kind === "company",
    )
    .sort((a, b) => a.lineId.localeCompare(b.lineId));
}

// No implied split of a partly delivered line. Wait for the signed work and
// the agreed observation period on every eligible line of this order.
export async function commissionBasis(
  ctx: DeliveryContext,
  state: LedgerState,
  cmd: Payable,
  proposal: Payable,
) {
  const { caseID, beneficiaryRef, contractVersion, currency, dueAt, basis: b } = cmd;
  if (b.kind !== "commission" || !("agreement" in b) || proposal.action !== "propose-payable")
    return fail(409);
  const { attributionKey, attributionRevision, ruleVersion } = b;
  const agreement = commissionAgreement(b.agreement);
  if (
    cmd.basisDigest !==
    decisionSeal(ctx.p, "commission-approval-v1", [
      caseID,
      proposal.termsDigest,
      attributionKey,
      attributionRevision,
      ruleVersion,
      beneficiaryRef,
      contractVersion,
      currency,
      dueAt,
      agreement,
    ])
  )
    return fail(409);

  const { source } = state;
  const { validFrom, validUntil, observationSeconds } = agreement;
  if (
    source.cancelled ||
    source.plan.currency !== cmd.currency ||
    source.version !== cmd.termsVersion ||
    source.digest !== cmd.termsDigest
  )
    return fail(409);
  // Authorize against today's order, but verify the private seal against
  // the proposal. A sibling amendment cannot change the earned service.
  const index = source.versions.findIndex(
    (v) => v.version === proposal.termsVersion && v.digest === proposal.termsDigest,
  );
  const services = eligible(source.plan);
  if (index < 0 || source.versions.slice(index).some((v) => !same(services, eligible(v.plan))))
    return fail(409);
  const funded = new Set<number>();
  const quote = await readQuoteV3Stored(ctx.p, ctx.req, source.plan.quoteID);
  const contract = await effectiveContract(ctx, quote);
  const lines: ServiceAmount[] = [];
  let grossMinor = 0n;
  for (const term of services) {
    const { lineId, amountMinor } = term;
    const id = source.items.get(lineId) ?? fail(409);
    const line = contract.lines.get(id) ?? fail(409);
    const version =
      source.versions.find((v) =>
        v.plan.lines.some((l) => l.lineId === lineId && l.sourceVersion === term.sourceVersion),
      ) ?? fail(409);
    if (
      version.signedAt < validFrom ||
      version.signedAt >= validUntil ||
      source.blocked.has(id) ||
      line.paymentArrangement.kind === "pay-third-party"
    )
      return fail(409);
    const parts = state.installments.filter((i) => i.lineId === lineId);
    if (
      !parts.length ||
      parts.some(
        (i) =>
          source.closed.has(i.installmentID) ||
          i.blocked ||
          i.frozen ||
          i.H ||
          i.pendingReview ||
          i.assigned < i.amount,
      )
    )
      return fail(409);
    for (const part of parts) {
      let assigned = 0n;
      for (const payment of state.payments) {
        const portion = payment.amounts.get(part.installmentID) ?? 0n;
        if (portion <= 0n) continue;
        if (payment.reconciliationHold || payment.pending) return fail(409);
        funded.add(payment.rootID);
        assigned += portion;
      }
      if (assigned !== part.assigned) return fail(503);
    }
    const work = await workHistory(ctx, id, line);
    const end = work.reports.at(-1)?.performedAt;
    if (
      !end ||
      work.remaining !== 0 ||
      Date.parse(end) + observationSeconds * 1000 > Date.parse(source.now)
    )
      return fail(409);
    lines.push({ lineId, amountMinor });
    grossMinor += BigInt(amountMinor);
  }
  if (
    !grossMinor ||
    commissionDelta({ ...agreement, grossMinor, refundMinor: 0n }, 0n) !== BigInt(cmd.amountMinor)
  )
    return fail(409);
  const roots = "{" + [...funded].join(",") + "}";
  const blocked = await ctx.query(
    sql`SELECT 1 FROM finance_adjustment_blocks WHERE root_id=ANY(${roots}::integer[]) LIMIT 1`,
  );
  if (blocked.rows.length) return fail(409);
  return lines;
}

export async function commissionPayable(ctx: DeliveryContext, scope: OutflowScope, cmd: Payable) {
  const { basis: b, caseID, beneficiaryRef, contractVersion, currency, dueAt, amountMinor } = cmd;
  if (scope.payee.kind !== "company") return fail(403);
  if (b.kind !== "commission" || !("agreement" in b)) return fail(409);
  const agreement = commissionAgreement(b.agreement);
  const { attributionKey, attributionRevision, ruleVersion } = b;
  const { decisionRef, previousPayableID } = agreement;
  // A decision may be reused across neither proposals nor beneficiaries.
  // A contract version can cover many orders but cannot redefine its rules.
  const {
    validFrom,
    validUntil,
    observationSeconds,
    calculation,
    rounding,
    clawback,
    contractRef,
  } = agreement;
  const snapshot = JSON.stringify({
    beneficiaryRef,
    currency,
    basis: {
      agreement: {
        validFrom,
        validUntil,
        observationSeconds,
        calculation,
        rounding,
        clawback,
      },
    },
  });
  const conflict = await ctx.query(sql`SELECT 1 FROM finance_outflows
 WHERE action='propose-payable' AND command->'basis'->>'kind'='commission'
 AND command->'basis'->'agreement'->>'contractRef'=${contractRef}
 AND command->>'contractVersion'=${String(contractVersion)}
 AND command->'basis'->>'ruleVersion'=${String(ruleVersion)}
 AND NOT (command @> ${snapshot}::jsonb) LIMIT 1`);
  if (conflict.rows.length) return fail(409);
  const rows = await signedOutflows(ctx, caseID);
  const previous = approvedCommissions(rows).at(-1);
  if (
    (previous?.payableID ?? null) !== previousPayableID ||
    (previous &&
      (previous.attributionKey !== attributionKey ||
        attributionRevision !== previous.attributionRevision + 1 ||
        previous.beneficiary === beneficiaryRef))
  )
    return fail(409);
  const prior = rows.findLast((r) => r.objectID === cmd.objectID);
  const proposal = cmd.action === "propose-payable" ? cmd : prior?.cmd;
  if (proposal?.action !== "propose-payable") return fail(409);
  const state = await readBalances(ctx, caseID);
  if (state.status !== "known") return fail(503);
  const lines = await commissionBasis(ctx, state, cmd, proposal);
  const fact = decisionSeal(ctx.p, "commission-payable-v1", [digestOutflow(cmd), lines]);
  if (cmd.action === "propose-payable") {
    return appendOutflow(ctx, scope, cmd, undefined, fact, {}, async (event) => {
      const result =
        await ctx.query(sql`INSERT INTO finance_payables(event_id,case_id,source_key,beneficiary,contract_version,kind,due_at,currency,amount_minor)
 VALUES(${event},${caseID},${decisionRef},${beneficiaryRef},${contractVersion},'commission',${dueAt}::timestamptz,${currency},${amountMinor})
 ON CONFLICT DO NOTHING RETURNING payable_id`);
      if (!result.rows.length) return fail(409);
    });
  }
  const payableID = prior?.facts.commission?.payable_id;
  if (
    !prior ||
    !payableID ||
    prior.cmd.action !== "propose-payable" ||
    prior.input !== cmd.proposalDigest ||
    prior.cmd.basisDigest !== cmd.basisDigest ||
    prior.cmd.amountMinor !== amountMinor ||
    !same(prior.cmd.basis, b)
  )
    return fail(409);
  await requireBoundGrant(
    ctx,
    prior.cmd.expectedActorID,
    { ...scope, capability: "propose-payable" },
    scope.actorID,
  );
  const account = {
    caseID,
    payableID,
    beneficiary: beneficiaryRef,
    currency,
    ruleVersion,
    attributionKey,
    attributionRevision,
    agreement,
    lines,
    initial: BigInt(amountMinor),
  };
  const { changes } = replayCommission(rows, account);
  return appendOutflow(ctx, scope, cmd, prior, fact, { commissionLines: lines }, async (event) => {
    if (previous)
      await postCommission(ctx, event, {
        account: previous,
        delta: -position(rows, previous).booked,
        trigger: event,
      });
    for (const change of changes) await postCommission(ctx, event, change);
  });
}

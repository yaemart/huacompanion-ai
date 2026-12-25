import { liveCommission } from "./commission-adjustments";
import { isDeepStrictEqual as same } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import { digestOutflow } from "../../lib/finance/digest";
import { normalizeReference, referenceVersion } from "../../lib/finance/reference";
import type { OutflowCommand } from "../../lib/finance/types";
import { decisionSeal } from "../delivery/decision-transaction";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { readBalances } from "./balances";
import { requireBoundGrant } from "./grants";
import type { OutflowScope } from "./outflow-access";
import { signedOutflows, type SignedOutflow } from "./outflow-history";
import { appendOutflow } from "./outflow-journal";
import { fail } from "./receipts";
import { refundImpact, postPending } from "./refund-verification";

export type Reversal = Extract<OutflowCommand, { sourceKey: string; originalEventID: number }>;
type Verified = Extract<OutflowCommand, { action: "verify-outflow" }>;

function matches(request: SignedOutflow, cmd: Extract<Reversal, { decision: string }>) {
  const c = request.cmd;
  return (
    c.action === "request-outflow-reversal" &&
    request.input === cmd.requestDigest &&
    c.originalEventID === cmd.originalEventID &&
    c.sourceKey === cmd.sourceKey &&
    c.impactDigest === cmd.impactDigest &&
    c.reason === cmd.reason &&
    c.amountMinor === cmd.amountMinor &&
    c.currency === cmd.currency &&
    same(c.evidence, cmd.evidence)
  );
}

// The proof is provisioned outside the command. Only the full, opposite cash
// movement for this exact verified attempt is eligible for this first version.
async function recovered(
  ctx: DeliveryContext,
  scope: OutflowScope,
  cmd: Reversal,
  original: Verified,
) {
  const { caseID, evidence: e, sourceKey, originalEventID } = cmd;
  const { channel, merchantAccountID, hold, attemptKey } = original;
  const { rows } =
    await ctx.query(sql`SELECT settlement,extract(epoch from clock_timestamp())*1000 AS ms
 FROM finance_payment_evidence WHERE case_id=${caseID} AND customer_id IS NULL
 AND reference=${e.reference} AND source=${e.source} AND content_digest=${e.contentDigest}`);
  const proof = rows[0]?.settlement as Record<string, unknown> | undefined;
  if (
    !proof ||
    typeof proof.reference !== "string" ||
    typeof proof.occurredAt !== "string" ||
    e.source !== original.evidence.source ||
    !same(proof, {
      channel,
      merchantAccountID,
      reference: proof.reference,
      occurredAt: proof.occurredAt,
      amountMinor: hold.amountMinor,
      currency: hold.currency,
      attemptKey,
      hold,
      payee: scope.payee,
      direction: "inbound",
      outcome: "recovered",
      originalEventID,
      sourceKey,
    })
  )
    return fail(409);
  const time = Date.parse(proof.occurredAt);
  if (
    !Number.isFinite(time) ||
    new Date(time).toISOString() !== proof.occurredAt ||
    time < Date.parse(original.occurredAt) ||
    time > Number(rows[0].ms)
  )
    return fail(409);
  let ref: string;
  try {
    ref = normalizeReference(channel, proof.reference);
  } catch {
    return fail(409);
  }
  const prior =
    await ctx.query(sql`SELECT 1 FROM finance_outflow_transactions WHERE evidence=${e.reference}
 OR (channel=${channel} AND merchant_account_id=${merchantAccountID} AND direction='inbound' AND normalized=${ref})
 UNION ALL SELECT 1 FROM finance_payment_roots WHERE channel=${channel} AND merchant_account_id=${merchantAccountID}
 AND direction='inbound' AND normalized=${ref} LIMIT 1`);
  if (prior.rows.length) return fail(409);
  return ref;
}

async function basis(ctx: DeliveryContext, scope: OutflowScope, cmd: Reversal) {
  const chain = (await signedOutflows(ctx, cmd.caseID)).filter((r) => r.objectID === cmd.objectID);
  const latest = chain.at(-1) ?? fail(404);
  const original = chain.find((r) => r.event === cmd.originalEventID) ?? fail(404);
  const c = original.cmd;
  if (
    c.action !== "verify-outflow" ||
    c.hold.kind !== "refund" ||
    !original.facts.transaction ||
    c.amountMinor !== cmd.amountMinor ||
    c.currency !== cmd.currency ||
    !original.refundImpact
  )
    return fail(409);
  const prior = chain.findLast(
    (r) => "sourceKey" in r.cmd && r.cmd.originalEventID === cmd.originalEventID,
  );
  if (cmd.action === "request-outflow-reversal") {
    if (
      prior &&
      !(prior.cmd.action === "review-outflow-reversal" && prior.cmd.decision === "reject")
    )
      return fail(409);
    if (
      (
        await ctx.query(
          sql`SELECT 1 FROM finance_outflows WHERE action='request-outflow-reversal' AND command->>'sourceKey'=${cmd.sourceKey}`,
        )
      ).rows.length
    )
      return fail(409);
  } else {
    if (!prior || !matches(prior, cmd) || prior.cmd.action !== "request-outflow-reversal")
      return fail(409);
    if (cmd.decision === "reject") return { latest, impactDigest: cmd.impactDigest, posting: null };
    await requireBoundGrant(ctx, prior.cmd.expectedActorID, {
      teamID: scope.teamID,
      caseID: cmd.caseID,
      payee: scope.payee,
      capability: "request-outflow-reversal",
    });
  }
  const ref = await recovered(ctx, scope, cmd, c);
  const ledger = await readBalances(ctx, cmd.caseID);
  if (ledger.status !== "known") return fail(503);
  const { allocationKey: key, paymentKey } = c.hold;
  const approval = chain.find((r) => r.event === c.hold.approvalID);
  const rootID = approval?.facts.refunds?.find(
    ({ source: s }) => (s.detail_id ?? s.credit_key ?? s.source_key) === key,
  )?.source.root_id;
  const payment = ledger.payments.find((p) => p.rootID === rootID) ?? fail(409);
  const detail = payment.details.get(key);
  const totals = detail?.outflow ?? payment.surplus.get(key);
  if (
    !totals ||
    totals.R < BigInt(cmd.amountMinor) ||
    payment.pending ||
    payment.reconciliationHold
  )
    return fail(409);
  const line = ledger.installments.find((i) => i.installmentID === detail?.installmentID);
  const impact = refundImpact(c, line?.purpose ?? "overpayment");
  if (!same(impact, original.refundImpact)) return fail(503);
  const adjustment = { ...impact, direction: "increase", originalEventID: original.event };
  const impactDigest = decisionSeal(ctx.p, "refund-recovery-basis-v1", [
    original.input,
    adjustment,
    cmd.sourceKey,
    cmd.evidence,
    cmd.termsDigest,
    paymentKey,
    payment.rootID,
    payment.revision,
    String(totals.R),
    line
      ? [
          line.installmentRevision,
          String(line.amount),
          String(line.assigned),
          String(line.R),
          String(line.H),
        ]
      : null,
  ]);
  return {
    latest,
    impactDigest,
    posting: { adjustment, ref, channel: c.channel, account: c.merchantAccountID },
  };
}

export async function previewRecovery(ctx: DeliveryContext, scope: OutflowScope, cmd: Reversal) {
  if (cmd.action !== "request-outflow-reversal") return fail(403);
  return (await basis(ctx, scope, cmd)).impactDigest;
}

export async function reverseOutflow(ctx: DeliveryContext, scope: OutflowScope, cmd: Reversal) {
  const { latest, impactDigest, posting } = await basis(ctx, scope, cmd);
  if (impactDigest !== cmd.impactDigest) return fail(409);
  const approved = cmd.action === "review-outflow-reversal" && cmd.decision === "approve";
  const metadata = approved && posting ? { recoveryImpact: posting.adjustment } : {};
  const fact = decisionSeal(ctx.p, "refund-recovery-v1", [digestOutflow(cmd), metadata]);
  const commission =
    approved && posting?.adjustment.kind === "revenue" ? await liveCommission(ctx, cmd) : undefined;
  return appendOutflow(ctx, scope, cmd, latest, fact, metadata, async (event) => {
    if (!approved || !posting) return;
    const { caseID, currency, amountMinor } = cmd;
    const { channel, account, ref, adjustment } = posting;
    const result = await ctx.query(sql`INSERT INTO finance_outflow_transactions
 (event_id,case_id,currency,amount_minor,channel,merchant_account_id,direction,normalized,normalization_version,evidence)
 VALUES(${event},${caseID},${currency},${amountMinor},${channel},${account},'inbound',${ref},${referenceVersion},${cmd.evidence.reference})
 ON CONFLICT DO NOTHING RETURNING event_id`);
    if (!result.rows.length) return fail(409);
    await postPending(ctx, event, caseID, adjustment.sourceKey, commission);
  });
}

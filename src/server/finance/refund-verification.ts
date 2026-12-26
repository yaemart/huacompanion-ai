import type { LiveCommission } from "./commission-adjustments";
import { isDeepStrictEqual as same } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import { normalizeReference, referenceVersion } from "../../lib/finance/reference";
import type { OutflowCommand } from "../../lib/finance/types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { OutflowScope } from "./outflow-access";
import { fail } from "./receipts";

type EvidenceCommand = Extract<
  OutflowCommand,
  { action: "record-outflow" | "verify-outflow" | "fail-outflow" }
>;
type Verified = Extract<EvidenceCommand, { action: "verify-outflow" }>;

function normalized(channel: string, reference: string) {
  try {
    return normalizeReference(channel, reference);
  } catch {
    return fail(409);
  }
}

// Only the isolated fixture provisions private bank facts. An operator's reason,
// an upload or an unknown result cannot establish that a payment failed.
export async function refundEvidence(
  ctx: DeliveryContext,
  scope: OutflowScope,
  cmd: EvidenceCommand,
  startedAt: string,
) {
  const { hold: h, evidence: e, caseID } = cmd;
  const { rows } = await ctx.query(sql`SELECT e.settlement,
 (extract(epoch FROM clock_timestamp())*1000)::text AS now
 FROM finance_payment_evidence e WHERE e.case_id=${caseID} AND e.reference=${e.reference}
 AND e.customer_id IS NULL AND e.source=${e.source} AND e.content_digest=${e.contentDigest}`);
  const row = rows[0];
  const proof = row?.settlement as Record<string, unknown> | null;
  if (
    !proof ||
    typeof proof.channel !== "string" ||
    typeof proof.merchantAccountID !== "number" ||
    !Number.isSafeInteger(proof.merchantAccountID) ||
    proof.merchantAccountID <= 0
  )
    return fail(409);
  const channel = proof.channel;
  const account = proof.merchantAccountID;
  // Refunds and collection mandates still require the exact original account.
  // For our own liabilities the private outgoing proof identifies the bank.
  const keys =
    h.kind === "refund"
      ? [h.paymentKey]
      : (
          await ctx.query(sql`SELECT o.command->'basis'->>'paymentKey' AS key
 FROM finance_settlement_allocations a JOIN finance_payables y USING(payable_id)
 JOIN finance_outflows o ON y.event_id=o.event_id
 WHERE a.event_id=${h.approvalID} AND y.kind='remittance' AND a.case_id=${caseID}`)
        ).rows.map((r) => r.key);
  for (const key of keys) {
    if (typeof key !== "string") return fail(409);
    const match =
      await ctx.query(sql`SELECT 1 FROM finance_payer_proofs p JOIN finance_payment_roots r ON r.id=p.root_id
 WHERE p.payment_key=${key} AND r.currency=${h.currency} AND r.direction='inbound'
 AND r.channel=${channel} AND r.merchant_account_id=${account}`);
    if (!match.rows.length) return fail(409);
  }
  const failed = cmd.action === "fail-outflow";
  if (
    typeof proof.reference !== "string" ||
    typeof proof.occurredAt !== "string" ||
    (scope.payee.kind === "provider") !== (e.source === "provider")
  )
    return fail(409);
  const time = Date.parse(proof.occurredAt);
  if (
    !Number.isFinite(time) ||
    new Date(time).toISOString() !== proof.occurredAt ||
    time < Date.parse(startedAt) ||
    time > Number(row.now)
  )
    return fail(409);
  const ref = normalized(channel, proof.reference);
  if (
    !failed &&
    (cmd.channel !== channel ||
      cmd.merchantAccountID !== account ||
      cmd.occurredAt !== proof.occurredAt ||
      normalized(channel, cmd.reference) !== ref)
  )
    return fail(409);
  if (
    !same(proof, {
      channel,
      merchantAccountID: account,
      reference: proof.reference,
      occurredAt: proof.occurredAt,
      amountMinor: h.amountMinor,
      currency: h.currency,
      attemptKey: cmd.attemptKey,
      hold: h,
      payee: scope.payee,
      direction: "outbound",
      outcome: failed ? "not-executed" : "settled",
    })
  )
    return fail(409);
  // The global finance write lock covers records waiting for independent verification too.
  // The unique transaction constraint remains the final check when settling.
  const prior = await ctx.query(sql`SELECT 1 FROM finance_outflow_transactions
 WHERE evidence=${e.reference} OR (channel=${channel} AND merchant_account_id=${account} AND direction='outbound' AND normalized=${ref})
 UNION ALL SELECT 1 FROM finance_outflows o WHERE action IN ('record-outflow','fail-outflow')
 AND (o.command->'evidence'->>'reference'=${e.reference} OR
 (o.command->>'channel'=${channel} AND o.command->>'merchantAccountID'=${String(account)}
 AND upper(replace(btrim(o.command->>'reference'),'-',''))=${ref}))
 AND o.command->>'attemptKey'<>${cmd.attemptKey} LIMIT 1`);
  if (prior.rows.length) return fail(409);
  return ref;
}

export function refundImpact(cmd: Verified, purpose: string) {
  const h = cmd.hold;
  if (h.kind !== "refund") return fail(403);
  const kind =
    purpose === "deposit"
      ? "deposit"
      : purpose === "collection"
        ? "collection"
        : purpose === "overpayment"
          ? "overpayment"
          : purpose === "direct"
            ? "direct"
            : "revenue";
  return {
    kind,
    direction: "decrease",
    sourceKey: h.allocationKey,
    originalPayment: h.paymentKey,
    amountMinor: h.amountMinor,
    currency: h.currency,
    version: 1,
  };
}

export async function postRefund(
  ctx: DeliveryContext,
  cmd: Verified,
  event: number,
  ref: string,
  commission?: LiveCommission,
) {
  const { query } = ctx;
  const { caseID, attemptKey, hold: h } = cmd;
  const transaction = await query(sql`INSERT INTO finance_outflow_transactions
 (event_id,case_id,attempt_key,currency,amount_minor,channel,merchant_account_id,direction,normalized,normalization_version,evidence)
 VALUES(${event},${caseID},${attemptKey},${h.currency},${h.amountMinor},${cmd.channel},${cmd.merchantAccountID},
 'outbound',${ref},${referenceVersion},${cmd.evidence.reference}) ON CONFLICT DO NOTHING RETURNING event_id`);
  if (!transaction.rows.length) return fail(409);
  if (h.kind === "refund") await postPending(ctx, event, caseID, h.allocationKey, commission);
}

export async function postPending(
  ctx: DeliveryContext,
  event: number,
  caseID: number,
  sourceKey: string,
  commission?: LiveCommission,
) {
  const { query } = ctx;
  // Rule 1 marks the source for review. It never assumes a commission rate or supplier price.
  await query(sql`INSERT INTO finance_outflow_pending(event_id,case_id,purpose,source_key,rule_version)
 SELECT ${event},${caseID},purpose,${sourceKey},1 FROM
 (VALUES ('commission'),('supplier'),('reconciliation')) AS pending(purpose)`);
  await commission?.(event);
}

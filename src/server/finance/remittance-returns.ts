import { isDeepStrictEqual as same } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import { coverage } from "../../lib/finance/coverage";
import { readBalances, type LedgerState } from "./balances";
import { digestOutflow } from "../../lib/finance/digest";
import { normalizeReference, referenceVersion } from "../../lib/finance/reference";
import type { OutflowCommand } from "../../lib/finance/types";
import { decisionSeal } from "../delivery/decision-transaction";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { requireBoundGrant } from "./grants";
import type { OutflowScope } from "./outflow-access";
import { signedOutflows, type SignedOutflow } from "./outflow-history";
import { appendOutflow } from "./outflow-journal";
import { fail } from "./receipts";

export type ReturnCommand = Extract<
  OutflowCommand,
  { action: "record-remittance-return" | "verify-remittance-return" }
>;

// A returned amount is attributed to one verified outbound attempt. Recording a
// bank fact alone never frees S, including when a second partial return arrives.
export async function remittanceReturn(
  ctx: DeliveryContext,
  scope: OutflowScope,
  cmd: ReturnCommand,
) {
  const {
    caseID,
    allocationKey,
    allocationRevision,
    originalEventID,
    amountMinor,
    currency,
    reference,
    occurredAt,
    channel,
    merchantAccountID,
    evidence,
  } = cmd;
  const chain = (await signedOutflows(ctx, caseID)).filter((r) => r.objectID === cmd.objectID);
  const original = chain.find((r) => r.event === originalEventID)?.cmd;
  const prior = chain.at(-1) ?? fail(409);
  if (
    original?.action !== "verify-outflow" ||
    original.hold.kind !== "settlement" ||
    channel !== original.channel ||
    merchantAccountID !== original.merchantAccountID ||
    currency !== original.currency ||
    occurredAt < original.occurredAt ||
    evidence.source === "provider"
  )
    return fail(409);
  const match = await ctx.query(sql`SELECT payable_id FROM finance_payables
 WHERE case_id=${caseID} AND kind='remittance' AND collection_key=${allocationKey} AND beneficiary=${original.hold.beneficiaryRef}`);
  const entry = original.hold.entries.find((e) => e.payableID === match.rows[0]?.payable_id);
  if (!entry || entry.allocationRevision !== allocationRevision) return fail(409);
  let remaining = entry.amountMinor;
  for (const row of chain) {
    const c = row.cmd;
    if (
      c.action === "verify-remittance-return" &&
      c.originalEventID === originalEventID &&
      c.allocationKey === allocationKey
    )
      remaining -= c.amountMinor;
  }
  if (amountMinor > remaining) return fail(409);
  const external = { currency, amountMinor, occurredAt, reference, channel, merchantAccountID };
  const record = prior.cmd;
  if (cmd.action === "verify-remittance-return") {
    if (
      record.action !== "record-remittance-return" ||
      prior.input !== cmd.recordDigest ||
      !same(record.evidence, evidence) ||
      record.originalEventID !== originalEventID ||
      record.allocationKey !== allocationKey ||
      record.allocationRevision !== allocationRevision ||
      record.reference !== reference ||
      record.amountMinor !== amountMinor ||
      record.occurredAt !== occurredAt
    )
      return fail(409);
    await requireBoundGrant(
      ctx,
      record.expectedActorID,
      { ...scope, capability: "record-remittance-return" },
      scope.actorID,
    );
  } else if (record.action !== "verify-outflow" && record.action !== "verify-remittance-return")
    return fail(409);
  const { rows } =
    await ctx.query(sql`SELECT settlement FROM finance_payment_evidence WHERE case_id=${caseID}
 AND reference=${evidence.reference} AND source=${evidence.source} AND content_digest=${evidence.contentDigest}
 AND customer_id IS NULL AND clock_timestamp()>=${occurredAt}::timestamptz`);
  if (
    !same(rows[0]?.settlement, {
      ...external,
      attemptKey: original.attemptKey,
      hold: original.hold,
      direction: "inbound",
      payee: { kind: "company" },
      outcome: "settled",
      originalEventID,
      allocationKey,
      allocationRevision,
    })
  )
    return fail(409);
  let ref: string;
  try {
    ref = normalizeReference(channel, reference);
  } catch {
    return fail(409);
  }
  const duplicate =
    await ctx.query(sql`SELECT 1 FROM finance_payment_roots WHERE direction='inbound' AND channel=${channel}
 AND merchant_account_id=${merchantAccountID} AND normalized=${ref}
 UNION ALL SELECT 1 FROM finance_outflow_transactions WHERE evidence=${evidence.reference} OR
 (direction='inbound' AND channel=${channel} AND merchant_account_id=${merchantAccountID} AND normalized=${ref})
 UNION ALL SELECT 1 FROM finance_outflows WHERE action='record-remittance-return'
 AND event_id<>${cmd.action === "verify-remittance-return" ? prior.event : 0} AND
 (command->'evidence'->>'reference'=${evidence.reference} OR
 (command->>'channel'=${channel} AND command->>'merchantAccountID'=${String(merchantAccountID)}
 AND upper(replace(btrim(command->>'reference'),'-',''))=${ref})) LIMIT 1`);
  if (duplicate.rows.length) return fail(409);
  const fact = decisionSeal(ctx.p, "remittance-return-v1", [digestOutflow(cmd), originalEventID]);
  return appendOutflow(ctx, scope, cmd, prior, fact, {}, async (event) => {
    if (cmd.action === "verify-remittance-return") {
      await ctx.query(sql`INSERT INTO finance_outflow_transactions
 (event_id,case_id,currency,amount_minor,channel,merchant_account_id,direction,normalized,normalization_version,evidence)
 VALUES(${event},${caseID},${currency},${amountMinor},${channel},${merchantAccountID},'inbound',${ref},${referenceVersion},${evidence.reference})`);
    }
  });
}

// Internal review by signed refund object, never a new hold or a promise of
// credit. Two applications for the same source must not be added together.
export async function remittanceGaps(ctx: DeliveryContext, caseID: number, objectID: number) {
  const rows = await signedOutflows(ctx, caseID);
  const request = rows.findLast((r) => r.objectID === objectID);
  if (!request || !("aftercareKey" in request.cmd)) return fail(404);
  if (request.cmd.action === "approve-refund" || request.cmd.action === "reject-refund") return [];
  const state = await readBalances(ctx, caseID);
  if (state.status !== "known") return fail(503);
  return gapsForRequest(rows, state, request);
}

export function gapsForRequest(rows: SignedOutflow[], state: LedgerState, request: SignedOutflow) {
  if (
    !("aftercareKey" in request.cmd) ||
    request.cmd.action === "approve-refund" ||
    request.cmd.action === "reject-refund"
  )
    return [];
  const result = [];
  for (const e of request.cmd.entries) {
    if (e.kind !== "installment") continue;
    const key = e.allocationKey;
    const live = state.payments.find((p) => p.details.has(key))?.details.get(key);
    if (!live || !live.outflow.S) continue;
    const free = coverage(0n, [{ A: live.amount - live.moved, ...live.outflow }]).free;
    const gap = BigInt(e.amountMinor) - free;
    if (gap <= 0n) continue;
    const approvals = new Map<number, bigint>();
    for (const row of rows) {
      if (row.cmd.action !== "approve-settlement") continue;
      const part = row.facts.allocations?.find((a) => a.source?.source_key === key);
      if (part) approvals.set(row.event, BigInt(part.part.amount_minor));
    }
    const outstanding = new Map<number, bigint>();
    for (const { cmd, event } of rows) {
      if (
        cmd.action === "verify-outflow" &&
        cmd.hold.kind === "settlement" &&
        approvals.has(cmd.hold.approvalID)
      ) {
        outstanding.set(event, approvals.get(cmd.hold.approvalID)!);
      } else if (cmd.action === "verify-remittance-return" && cmd.allocationKey === key) {
        const prior = outstanding.get(cmd.originalEventID) ?? fail(503);
        outstanding.set(cmd.originalEventID, prior - BigInt(cmd.amountMinor));
      }
    }
    const sources = [...outstanding].filter(([, amount]) => amount > 0n);
    if (sources.reduce((total, [, amount]) => total + amount, 0n) !== live.outflow.S)
      return fail(503);
    result.push({
      allocationKey: key,
      amountMinor: gap < live.outflow.S ? gap : live.outflow.S,
      originalEvents: sources.map(([event]) => event),
    });
  }
  return result;
}

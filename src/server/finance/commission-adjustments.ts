import { sql } from "@payloadcms/db-postgres";
import { commissionDelta, commissionPosition } from "../../lib/finance/commission";
import { commissionAgreement } from "../../lib/finance/outflow-protocol";
import type { OutflowCommand } from "../../lib/finance/types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { signedOutflows, type SignedOutflow, type ServiceAmount } from "./outflow-history";
import { fail } from "./receipts";

export type Commission = {
  payableID: number;
  beneficiary: string;
  caseID: number;
  currency: string;
  ruleVersion: number;
  attributionKey: string;
  attributionRevision: number;
  agreement: ReturnType<typeof commissionAgreement>;
  lines: ServiceAmount[];
  initial: bigint;
};

export function approvedCommissions(rows: SignedOutflow[]) {
  return rows.flatMap(({ cmd, objectID, commissionLines }) => {
    if (cmd.action !== "approve-payable" || cmd.basis.kind !== "commission") return [];
    const basis = cmd.basis;
    if (!("agreement" in basis) || !commissionLines) return fail(503);
    const agreement = commissionAgreement(basis.agreement);
    const payable = rows.find((r) => r.event === objectID)?.facts.commission;
    if (
      !payable ||
      payable.source_key !== agreement.decisionRef ||
      payable.beneficiary !== cmd.beneficiaryRef ||
      payable.currency !== cmd.currency ||
      payable.amount_minor !== cmd.amountMinor
    )
      return fail(503);
    return [
      {
        payableID: payable.payable_id,
        beneficiary: cmd.beneficiaryRef,
        caseID: cmd.caseID,
        currency: cmd.currency,
        ruleVersion: basis.ruleVersion,
        attributionKey: basis.attributionKey,
        attributionRevision: basis.attributionRevision,
        agreement,
        lines: commissionLines,
        initial: BigInt(cmd.amountMinor),
      },
    ];
  });
}

export function position(rows: SignedOutflow[], account: Commission) {
  const { payableID, beneficiary, ruleVersion } = account;
  let booked = account.initial;
  let paid = 0n;
  for (const { cmd, facts } of rows) {
    for (const change of facts.changes ?? []) {
      if (change.payable_id !== payableID) continue;
      if (
        change.rule_version !== ruleVersion ||
        !["increase", "decrease"].includes(change.direction)
      )
        return fail(503);
      booked += (change.direction === "increase" ? 1n : -1n) * BigInt(change.amount_minor);
    }
    if (cmd.action === "verify-outflow" && cmd.hold.kind === "settlement" && facts.transaction) {
      for (const part of cmd.hold.entries)
        if (part.payableID === payableID) paid += BigInt(part.amountMinor);
    }
  }
  return { payableID, beneficiary, ruleVersion, booked, paid, ...commissionPosition(booked, paid) };
}

export async function commissionStatus(ctx: DeliveryContext, caseID: number) {
  const rows = await signedOutflows(ctx, caseID);
  const accounts = approvedCommissions(rows);
  if (!accounts.length) return { status: "pending" as const };
  return { status: "known" as const, accounts: accounts.map((a) => position(rows, a)) };
}

type Change = { account: Commission; delta: bigint; trigger: number };
export async function postCommission(ctx: DeliveryContext, event: number, change?: Change) {
  if (!change || !change.delta) return;
  const { account, delta, trigger } = change;
  const { caseID, payableID, beneficiary, currency, ruleVersion } = account;
  await ctx.query(sql`INSERT INTO finance_payable_adjustments
 (event_id,case_id,payable_id,beneficiary,currency,amount_minor,direction,trigger_event,rule_version)
 VALUES(${event},${caseID},${payableID},${beneficiary},${currency},${Number(delta < 0n ? -delta : delta)},
 ${delta < 0n ? "decrease" : "increase"},${trigger},${ruleVersion})`);
}

// Only the original approved allocation identifies the affected service. A
// recovery cancels that exact refund even when it arrives after reattribution.
function calculator(rows: SignedOutflow[], account: Commission) {
  const events = new Map(rows.map((r) => [r.event, r]));
  const totals = new Map<string, bigint>();
  const grossMinor = account.lines.reduce((s, l) => s + BigInt(l.amountMinor), 0n);
  return (cmd: OutflowCommand, trigger: number, booked: bigint) => {
    const restored = cmd.action === "review-outflow-reversal" && cmd.decision === "approve";
    const original = restored ? events.get(cmd.originalEventID)?.cmd : cmd;
    if (original?.action !== "verify-outflow" || original.hold.kind !== "refund") return;
    const h = original.hold;
    const approval = events.get(h.approvalID)?.cmd;
    if (approval?.action !== "approve-refund") return fail(503);
    const part = approval.entries.find((e) => e.allocationKey === h.allocationKey) ?? fail(503);
    if (part.kind !== "installment" || !account.lines.some((l) => l.lineId === part.lineId)) return;
    const net = (totals.get(part.lineId) ?? 0n) + (restored ? -1n : 1n) * BigInt(h.amountMinor);
    if (net < 0n) return fail(503);
    totals.set(part.lineId, net);
    let refundMinor = 0n;
    for (const l of account.lines) {
      const amount = totals.get(l.lineId) ?? 0n;
      refundMinor += amount > l.amountMinor ? BigInt(l.amountMinor) : amount;
    }
    const delta = commissionDelta({ ...account.agreement, grossMinor, refundMinor }, booked);
    return { account, delta, trigger };
  };
}

export function replayCommission(rows: SignedOutflow[], account: Commission) {
  const calculate = calculator(rows, account);
  let booked = account.initial;
  const changes: Change[] = [];
  for (const r of rows) {
    const source = r.facts.pending?.find((p) => p.purpose === "commission");
    if (!source) continue;
    const c = r.cmd;
    const original =
      c.action === "review-outflow-reversal"
        ? rows.find((r) => r.event === c.originalEventID)?.cmd
        : c;
    if (
      original?.action !== "verify-outflow" ||
      original.hold.kind !== "refund" ||
      source.source_key !== original.hold.allocationKey
    )
      return fail(503);
    const change = calculate(c, r.event, booked);
    if (change?.delta) {
      changes.push(change);
      booked += change.delta;
    }
  }
  return { changes, booked, calculate };
}

// Read the signed prefix before appendOutflow creates the unsealed header.
export async function liveCommission(ctx: DeliveryContext, cmd: OutflowCommand) {
  const rows = await signedOutflows(ctx, cmd.caseID);
  const account = approvedCommissions(rows).at(-1);
  if (!account) return;
  const { calculate, booked } = replayCommission(rows, account);
  if (booked !== position(rows, account).booked) return fail(503);
  return (event: number) => postCommission(ctx, event, calculate(cmd, event, booked));
}
export type LiveCommission = Awaited<ReturnType<typeof liveCommission>>;

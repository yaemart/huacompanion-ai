import { sql } from "@payloadcms/db-postgres";
import { isDeepStrictEqual as same } from "node:util";
import { coverage, type Part } from "../../lib/finance/coverage";
import { normalizeReference, referenceVersion } from "../../lib/finance/reference";
import type { OutflowCommand } from "../../lib/finance/types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { LedgerState } from "./balances";
import type { SignedOutflow } from "./outflow-history";
import { fail } from "./receipts";

type Payment = LedgerState["payments"][number];
type Installment = LedgerState["installments"][number];
type Totals = Pick<Part, "R" | "H" | "S" | "J">;
type Source = NonNullable<SignedOutflow["facts"]["refunds"]>[number]["source"];
type Hold = Extract<OutflowCommand, { action: "start-outflow" }>["hold"];
type Slice = { payment: Payment; key: string; totals: Totals; part?: Installment; amount: bigint };
type Reservation = {
  approval: SignedOutflow;
  slices: Slice[];
  hold?: Hold;
  attempt?: string;
  unknown?: boolean;
  record?: SignedOutflow;
  closed?: boolean;
};

export function emptyOutflow(): Totals {
  return { R: 0n, H: 0n, S: 0n, J: 0n };
}

export function hasOutflow(payment: Payment) {
  return (
    payment.surplus.size > 0 ||
    Array.from(payment.details.values()).some(({ outflow: d }) => d.R || d.H || d.S || d.J)
  );
}

export function refreshCoverage(i: Installment) {
  const { assigned: A, R, H, S, J, frozen } = i;
  // Per-source limits are checked in apply(). Cumulative gross and refunds
  // can each exceed the single-transaction cap after multiple top-ups.
  const received = A - R;
  const covered = received - H - frozen;
  const free = covered - S - J;
  if (free < 0n) return fail(503);
  i.free = free;
  i.transferable = free;
  i.gap = i.amount > covered ? i.amount - covered : 0n;
  i.topUp = i.amount > received ? i.amount - received : 0n;
}

function findSource(state: LedgerState, s: Source, amount: number) {
  const payment = state.payments.find((p) => p.rootID === s.root_id);
  if (
    !payment ||
    payment.pending ||
    payment.owner !== state.source.plan.caseID ||
    payment.termsID !== state.source.termsID ||
    payment.currency !== s.currency
  )
    return fail(503);
  const key = s.detail_id ?? s.credit_key;
  if (s.surplus) {
    if (key || payment.unallocated < BigInt(amount)) return fail(503);
    const totals = payment.surplus.get(s.source_key) ?? { A: 0n, ...emptyOutflow() };
    totals.A += BigInt(amount);
    payment.unallocated -= BigInt(amount);
    payment.assigned += BigInt(amount);
    payment.surplus.set(s.source_key, totals);
    return {
      payment,
      key: s.source_key,
      totals,
      amount: BigInt(amount),
      part: undefined,
      detail: undefined,
    };
  }
  const detail = key && payment.details.get(key);
  if (!detail || !!detail.transferred !== !!s.credit_key) return fail(503);
  const part = state.installments.find((i) => i.installmentID === detail.installmentID);
  if (!part || part.currency !== s.currency) return fail(503);
  return { payment, key, part, detail, totals: detail.outflow, amount: BigInt(amount) };
}

// Each event changes one or more original sources. Check every source before
// combining totals: a sibling's unused principal cannot cure an overdraft.
function apply(
  slices: Slice[],
  event: number,
  kind: "refund" | "settlement",
  step: "hold" | "verify" | "release" | "return",
) {
  const pending = kind === "refund" ? "H" : "J";
  const paid = kind === "refund" ? "R" : "S";
  const payments = new Set<Payment>();
  for (const { payment, part, totals, key, amount } of slices) {
    if (payment.pending) return fail(503);
    if (step === "hold") totals[pending] += amount;
    else if (step === "return") totals[paid] -= amount;
    else {
      totals[pending] -= amount;
      if (step === "verify") totals[paid] += amount;
    }
    if (part) {
      const detail = payment.details.get(key);
      if (!detail) return fail(503);
      coverage(0n, [{ A: detail.amount - detail.moved, ...totals }]);
      part[pending] += step === "hold" ? amount : step === "return" ? 0n : -amount;
      if (step === "verify") part[paid] += amount;
      if (step === "return") part[paid] -= amount;
      refreshCoverage(part);
    } else {
      const surplus = payment.surplus.get(key);
      if (!surplus) return fail(503);
      if (step === "release" || step === "return") {
        surplus.A -= amount;
        payment.unallocated += amount;
        payment.assigned -= amount;
        if (!surplus.A) payment.surplus.delete(key);
      }
      coverage(0n, [surplus]);
    }
    payments.add(payment);
  }
  for (const payment of payments) {
    payment.events.push(event);
    payment.revision++;
  }
}

async function refundSources(ctx: DeliveryContext, state: LedgerState, row: SignedOutflow) {
  const { facts, cmd } = row;
  const { refund, refunds } = facts;
  if (
    cmd.action !== "approve-refund" ||
    !refund ||
    !refunds ||
    refunds.length !== cmd.entries.length ||
    refund.basis_digest !== cmd.basisDigest ||
    refund.aftercare_key !== cmd.aftercareKey
  )
    return fail(503);
  const slices = [];
  for (const entry of cmd.entries) {
    const match = refunds.find(
      ({ source: s }) => (s.detail_id ?? s.credit_key ?? s.source_key) === entry.allocationKey,
    );
    if (
      !match ||
      match.part.amount_minor !== entry.amountMinor ||
      match.part.destination_ref !== entry.destinationRef ||
      match.part.source_revision !== entry.allocationRevision ||
      match.part.currency !== entry.currency ||
      match.source.surplus !== (entry.kind === "overpayment")
    )
      return fail(503);
    const slice = findSource(state, match.source, entry.amountMinor);
    const { payment, part, detail } = slice;
    const { rows } = await ctx.query(
      sql`SELECT root_id,payment_id,payer_ref,evidence_event FROM finance_payer_proofs WHERE payment_key=${entry.paymentKey}`,
    );
    const proof = rows[0];
    if (
      !proof ||
      proof.root_id !== payment.rootID ||
      proof.payment_id !== payment.id ||
      proof.payer_ref !== payment.payerRef ||
      proof.evidence_event !== payment.evidenceEventID ||
      payment.revision !== entry.balanceRevision
    )
      return fail(503);
    if (entry.kind === "installment") {
      if (
        !part ||
        !detail ||
        part.installmentID !== entry.installmentID ||
        part.lineId !== entry.lineId ||
        part.sourceVersion !== entry.sourceVersion ||
        part.installmentRevision !== entry.installmentRevision ||
        part.lineRevision !== entry.lineRevision ||
        detail.revision !== entry.allocationRevision ||
        match.right.origin_line !== entry.lineId
      )
        return fail(503);
    } else if (match.right.surplus_root_id !== payment.rootID) return fail(503);
    slices.push(slice);
  }
  if (slices.reduce((n, s) => n + s.amount, 0n) !== BigInt(refund.amount_minor)) return fail(503);
  return slices;
}

function settlementSources(state: LedgerState, row: SignedOutflow) {
  const { facts, cmd } = row;
  const { settlement, allocations } = facts;
  if (
    cmd.action !== "approve-settlement" ||
    !settlement ||
    !allocations ||
    allocations.length !== cmd.entries.length ||
    settlement.beneficiary !== cmd.beneficiaryRef ||
    settlement.destination_ref !== cmd.destinationRef
  )
    return fail(503);
  const slices = [];
  for (const entry of cmd.entries) {
    const match = allocations.find((x) => x.part.payable_id === entry.payableID);
    if (
      !match ||
      match.part.amount_minor !== entry.amountMinor ||
      match.part.currency !== entry.currency ||
      match.part.allocation_revision !== entry.allocationRevision
    )
      return fail(503);
    if (match.payable.kind !== "remittance") continue;
    if (!match.source || match.source.surplus) return fail(503);
    const slice = findSource(state, match.source, entry.amountMinor);
    if (slice.part?.purpose !== "collection") return fail(503);
    slices.push(slice);
  }
  return slices;
}

function checkTransaction(row: SignedOutflow, attempt: string | null) {
  const {
    cmd,
    facts: { transaction: t, evidence: e },
  } = row;
  if (
    (cmd.action !== "verify-outflow" && cmd.action !== "verify-remittance-return") ||
    !t ||
    !e ||
    t.attempt_key !== attempt ||
    t.direction !== (attempt ? "outbound" : "inbound") ||
    t.channel !== cmd.channel ||
    t.merchant_account_id !== cmd.merchantAccountID ||
    t.normalization_version !== referenceVersion ||
    t.normalized !== normalizeReference(cmd.channel, cmd.reference) ||
    t.amount_minor !== cmd.amountMinor ||
    t.currency !== cmd.currency ||
    e.reference !== cmd.evidence.reference ||
    e.content_digest !== cmd.evidence.contentDigest ||
    e.source !== cmd.evidence.source
  )
    return fail(503);
}

function checkHold(res: Reservation, hold: Hold) {
  const cmd = res.approval.cmd;
  if (hold.kind === "refund" && cmd.action === "approve-refund") {
    const entry = cmd.entries.find((e) => e.allocationKey === hold.allocationKey);
    if (
      !entry ||
      entry.paymentKey !== hold.paymentKey ||
      entry.destinationRef !== hold.destinationRef ||
      entry.allocationRevision !== hold.allocationRevision ||
      entry.currency !== hold.currency ||
      entry.amountMinor !== hold.amountMinor
    )
      return fail(503);
  } else if (hold.kind === "settlement" && cmd.action === "approve-settlement") {
    if (
      cmd.beneficiaryRef !== hold.beneficiaryRef ||
      cmd.destinationRef !== hold.destinationRef ||
      !same(cmd.entries, hold.entries)
    )
      return fail(503);
  } else return fail(503);
}

export function outflowReplay(ctx: DeliveryContext, state: LedgerState) {
  const holds = new Map<string, Reservation>();
  const refunded = new Map<number, { slices: Slice[]; original: SignedOutflow }>();
  const remitted = new Map<number, Slice[]>();
  const returns = new Map<string, SignedOutflow>();
  return async (row: SignedOutflow) => {
    const { event, cmd, facts } = row;
    const revision = state.source.versions.find((v) => v.version === cmd.termsVersion);
    if (
      !revision ||
      facts.header.terms_id !== state.source.termsID ||
      revision.digest !== cmd.termsDigest ||
      revision.plan.effectiveFingerprint !== cmd.effectiveFingerprint
    )
      return fail(503);
    if ("evidence" in cmd) {
      const e = facts.evidence;
      if (
        !e ||
        e.reference !== cmd.evidence.reference ||
        e.source !== cmd.evidence.source ||
        e.content_digest !== cmd.evidence.contentDigest
      )
        return fail(503);
    }
    if (cmd.action === "approve-refund") {
      const slices = await refundSources(ctx, state, row);
      apply(slices, event, "refund", "hold");
      for (const slice of slices)
        holds.set(event + "/" + slice.key, { approval: row, slices: [slice] });
      return;
    }
    if (cmd.action === "approve-settlement") {
      const slices = settlementSources(state, row);
      apply(slices, event, "settlement", "hold");
      holds.set(String(event), { approval: row, slices });
      return;
    }
    if (cmd.action === "record-remittance-return") {
      returns.set(row.input, row);
      return;
    }
    if (cmd.action === "verify-remittance-return") {
      const record = returns.get(cmd.recordDigest);
      const slice = remitted.get(cmd.originalEventID)?.find((s) => s.key === cmd.allocationKey);
      if (
        !record ||
        !slice ||
        record.cmd.action !== "record-remittance-return" ||
        record.cmd.originalEventID !== cmd.originalEventID ||
        record.cmd.allocationKey !== cmd.allocationKey ||
        record.cmd.allocationRevision !== cmd.allocationRevision ||
        record.cmd.amountMinor !== cmd.amountMinor ||
        record.cmd.currency !== cmd.currency ||
        record.cmd.channel !== cmd.channel ||
        record.cmd.merchantAccountID !== cmd.merchantAccountID ||
        record.cmd.reference !== cmd.reference ||
        record.cmd.occurredAt !== cmd.occurredAt ||
        record.objectID !== row.objectID ||
        record.facts.header.object_key !== facts.header.object_key ||
        slice.payment.details.get(slice.key)?.revision !== cmd.allocationRevision ||
        !same(record.cmd.evidence, cmd.evidence) ||
        slice.amount < BigInt(cmd.amountMinor) ||
        slice.payment.currency !== cmd.currency
      )
        return fail(503);
      checkTransaction(row, null);
      returns.delete(cmd.recordDigest);
      apply([{ ...slice, amount: BigInt(cmd.amountMinor) }], event, "settlement", "return");
      slice.amount -= BigInt(cmd.amountMinor);
      return;
    }
    if (cmd.action === "review-outflow-reversal" && cmd.decision === "approve") {
      const entry = refunded.get(cmd.originalEventID) ?? fail(503);
      const prior = entry.original.cmd;
      const t = facts.transaction;
      const proof = facts.evidence?.settlement;
      if (
        prior.action !== "verify-outflow" ||
        entry.original.objectID !== cmd.objectID ||
        prior.amountMinor !== cmd.amountMinor ||
        prior.currency !== cmd.currency ||
        !t ||
        t.attempt_key !== null ||
        t.direction !== "inbound" ||
        t.channel !== prior.channel ||
        t.merchant_account_id !== prior.merchantAccountID ||
        t.amount_minor !== cmd.amountMinor ||
        t.currency !== cmd.currency ||
        t.normalization_version !== referenceVersion ||
        !proof?.reference ||
        t.normalized !== normalizeReference(t.channel, proof.reference) ||
        !same(row.recoveryImpact, {
          ...(entry.original.refundImpact as object),
          direction: "increase",
          originalEventID: cmd.originalEventID,
        })
      )
        return fail(503);
      refunded.delete(cmd.originalEventID);
      apply(entry.slices, event, "refund", "return");
      return;
    }
    if (!("hold" in cmd)) return;
    const h = cmd.hold;
    const key = String(h.approvalID) + (h.kind === "refund" ? "/" + h.allocationKey : "");
    const res = holds.get(key);
    if (
      !res ||
      res.closed ||
      res.approval.objectID !== cmd.objectID ||
      res.approval.facts.header.object_key !== facts.header.object_key
    )
      return fail(503);
    checkHold(res, h);
    if (cmd.action === "cancel-outflow") {
      if (res.attempt) return fail(503);
      apply(res.slices, event, h.kind, "release");
      res.closed = true;
      return;
    }
    if (
      cmd.action === "start-outflow" ||
      cmd.action === "mark-outflow-unknown" ||
      cmd.action === "record-outflow"
    ) {
      for (const payment of new Set(res.slices.map((s) => s.payment))) payment.events.push(event);
    }
    if (cmd.action === "start-outflow") {
      const t = facts.attempt;
      if (
        res.attempt ||
        !t ||
        t.attempt_key !== cmd.attemptKey ||
        t.approval_id !== h.approvalID ||
        t.hold_key !== h.holdKey ||
        t.amount_minor !== h.amountMinor ||
        t.currency !== h.currency
      )
        return fail(503);
      res.attempt = cmd.attemptKey;
      res.hold = h;
      return;
    }
    if (res.attempt !== cmd.attemptKey || !same(res.hold, h)) return fail(503);
    if (cmd.action === "mark-outflow-unknown") {
      if (res.unknown || res.record) return fail(503);
      res.unknown = true;
      return;
    }
    if (cmd.action === "record-outflow") {
      if (res.record) return fail(503);
      res.record = row;
      return;
    }
    if (cmd.action === "verify-outflow") {
      const record = res.record?.cmd;
      if (
        !record ||
        record.action !== "record-outflow" ||
        res.record?.input !== cmd.recordDigest ||
        record.channel !== cmd.channel ||
        record.reference !== cmd.reference ||
        record.merchantAccountID !== cmd.merchantAccountID ||
        record.occurredAt !== cmd.occurredAt ||
        !same(record.evidence, cmd.evidence)
      )
        return fail(503);
      checkTransaction(row, res.attempt);
      apply(res.slices, event, h.kind, "verify");
      if (h.kind === "settlement") remitted.set(event, res.slices);
      else refunded.set(event, { slices: res.slices, original: row });
    } else if (cmd.action === "fail-outflow") {
      apply(res.slices, event, h.kind, "release");
    } else return fail(503);
    res.closed = true;
  };
}

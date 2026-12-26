import { payableBalance } from "../../lib/finance/settlement-math";
import type { SignedOutflow } from "./outflow-history";
import { fail } from "./receipts";

type Span = { from: number; to: number };
type Row = SignedOutflow;
const amount = (spans: Span[]) => spans.reduce((n, r) => n + BigInt(r.to - r.from), 0n);

// Replay half-open minor-unit intervals in event order. Cancellations leave
// holes. Later payments must not move into a disputed or previously paid hole.
function free(limit: number, taken: Span[], wanted = limit) {
  const slices: Span[] = [];
  let cursor = 0;
  for (const s of [...taken, { from: limit, to: limit }].sort((a, b) => a.from - b.from)) {
    if (cursor < s.from && wanted > 0) {
      const size = Math.min(wanted, s.from - cursor);
      slices.push({ from: cursor, to: cursor + size });
      wanted -= size;
    }
    cursor = Math.max(cursor, s.to);
  }
  return slices;
}

function giveBack(spans: Span[], value: number) {
  let left = value;
  for (const s of [...spans].reverse()) {
    const part = Math.min(s.to - s.from, left);
    s.to -= part;
    left -= part;
  }
  if (left) return fail(503);
}

export function payableSource(rows: Row[], payableID: number) {
  const proposal = rows.find(
    ({ facts: f }) => (f.payable ?? f.commission ?? f.remittance)?.payable_id === payableID,
  );
  if (!proposal || proposal.cmd.action !== "propose-payable") return fail(404);
  const chain = rows.filter((r) => r.objectID === proposal.objectID);
  const approval = chain.find((r) => r.cmd.action === "approve-payable");
  return { proposal, cmd: proposal.cmd, chain, approval, latest: chain.at(-1) ?? fail(503) };
}

export function project(rows: Row[], id: number, now: string) {
  const source = payableSource(rows, id);
  const { cmd: p, approval, latest } = source;
  const limit = p.amountMinor;
  const disputes = new Map<number, Span>();
  const removed: Span[] = [];
  const paused = new Set<number>();
  const held = new Map<number, Span[]>();
  const paid = new Map<number, Span[]>();
  const occupied = () => [...paid.values(), ...held.values()].flat();
  const frozen = () => [...disputes.values(), ...removed];
  const allocations = () => [...occupied(), ...frozen()];
  let reductions = 0n,
    increases = 0n;
  let allocationRevision = 1;
  let reservedAt = 0;
  let changedAt = 0;
  const pending = new Set<string>();
  const b = p.basis;
  const lines = new Set(
    b.kind === "service" ? [b.itemKey] : approval?.commissionLines?.map((l) => l.lineId),
  );
  const affected = new Set<number>();
  for (const row of rows) {
    const { cmd: c, event } = row;
    if (c.action === "approve-refund") {
      for (const e of c.entries) {
        if (
          b.kind === "remittance"
            ? b.allocationKey === e.allocationKey
            : e.kind === "installment" && lines.has(e.lineId)
        ) {
          pending.add(event + "/" + e.allocationKey);
          changedAt = event;
        }
      }
    }
    if (
      (c.action === "verify-outflow" ||
        c.action === "cancel-outflow" ||
        c.action === "fail-outflow") &&
      c.hold.kind === "refund"
    ) {
      if (pending.delete(c.hold.approvalID + "/" + c.hold.allocationKey)) {
        affected.add(event);
        changedAt = event;
      }
    }
    if (
      c.action === "review-outflow-reversal" &&
      c.decision === "approve" &&
      affected.has(c.originalEventID)
    )
      changedAt = event;
    if (row.objectID === source.proposal.objectID) {
      if (c.action === "dispute-payable") {
        disputes.set(event, { from: c.fromMinor, to: c.toMinor });
        // Only an intersecting approval loses its authority. Resolution frees the
        // amount for a fresh task but never revives that old approval.
        for (const [key, ranges] of held)
          if (ranges.some((s) => s.from < c.toMinor && c.fromMinor < s.to)) paused.add(key);
      }
      if (c.action === "resolve-dispute") {
        const span = disputes.get(c.disputeID) ?? fail(503);
        if (row.facts.changes?.some((x) => x.payable_id === id)) removed.push(span);
        disputes.delete(c.disputeID);
      }
    }
    for (const change of row.facts.changes ?? []) {
      if (change.payable_id !== id) continue;
      if (change.direction === "increase") increases += BigInt(change.amount_minor);
      else if (change.direction === "decrease") reductions += BigInt(change.amount_minor);
      else return fail(503);
      if (b.kind === "commission") changedAt = event;
      allocationRevision++;
    }
    if (c.action === "approve-settlement") {
      const entry = c.entries.find((e) => e.payableID === id);
      if (!entry) continue;
      const spans = free(limit, allocations(), entry.amountMinor);
      if (amount(spans) !== BigInt(entry.amountMinor)) return fail(503);
      held.set(event, spans);
      reservedAt = event;
      allocationRevision++;
    }
    if (
      (c.action === "verify-outflow" ||
        c.action === "cancel-outflow" ||
        c.action === "fail-outflow") &&
      c.hold.kind === "settlement"
    ) {
      const spans = held.get(c.hold.approvalID);
      if (!spans) continue;
      held.delete(c.hold.approvalID);
      reservedAt = event;
      if (c.action === "verify-outflow") paid.set(event, spans);
      allocationRevision++;
    }
    if (
      c.action === "verify-remittance-return" &&
      b.kind === "remittance" &&
      c.allocationKey === b.allocationKey
    ) {
      reservedAt = event;
      giveBack(paid.get(c.originalEventID) ?? fail(503), c.amountMinor);
      allocationRevision++;
    }
  }
  const settled = amount([...paid.values()].flat());
  const reserved = amount([...held.values()].flat());
  // A disputed cent already paid, removed or held cannot be frozen twice.
  const disputed =
    amount(free(limit, [...occupied(), ...removed])) - amount(free(limit, allocations()));
  const due = !!approval && p.dueAt <= now;
  const balance = payableBalance({
    currency: p.currency,
    approved: BigInt(limit),
    increases,
    reductions,
    settled,
    held: reserved,
    disputed,
    heldInDispute: 0n,
  });
  const status = !approval
    ? "draft"
    : !due
      ? "approved"
      : settled >= BigInt(limit) + increases - reductions
        ? "settled"
        : settled
          ? "partially-settled"
          : "due";
  const state = {
    payableID: id,
    payableRevision: latest.receipt.revision,
    allocationRevision: b.kind === "remittance" ? b.allocationRevision : allocationRevision,
    status,
    settled,
    held: reserved,
    disputed,
    recovery: balance.recovery,
    available: due ? balance.available : 0n,
    refundPending: pending.size > 0,
  };
  return {
    source,
    state,
    net: BigInt(limit) + increases - reductions,
    changedAt,
    reservedAt,
    disputes,
    removed,
    held,
    paused,
  };
}

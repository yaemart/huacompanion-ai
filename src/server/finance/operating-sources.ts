import { readQuoteV3Stored } from "../business/quote-v3-storage";
import { effectiveContract } from "../delivery/effective-contract";
import { workHistory } from "../delivery/execution";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { LedgerState } from "./balances";
import type { SignedOutflow } from "./outflow-history";
import { fail } from "./receipts";
import { gapsForRequest } from "./remittance-returns";

export type Segment = {
  payableID: number;
  from: number;
  to: number;
  priceVersion: number;
  evidenceEvent: number;
};
export function serviceInterval(
  rows: SignedOutflow[],
  proposal: number,
  segmentKey: string,
  payableID: number,
): Segment {
  // Freeze the evidence used at proposal. A later dispute must not move the
  // interval or turn later work into already approved supplier cost.
  const evidence = rows.findLast(
    (r) =>
      r.event < proposal &&
      r.cmd.action === "record-service-evidence" &&
      r.cmd.segmentKey === segmentKey,
  );
  if (!evidence || evidence.cmd.action !== "record-service-evidence") return fail(503);
  const { from, to, priceVersion } = evidence.cmd.proof;
  return { payableID, from, to, priceVersion, evidenceEvent: evidence.event };
}

export async function deliverySources(
  ctx: DeliveryContext,
  state: LedgerState,
  segments: Map<string, Segment[]>,
) {
  const quote = await readQuoteV3Stored(ctx.p, ctx.req, state.source.plan.quoteID);
  const contract = await effectiveContract(ctx, quote);
  if (contract.fingerprint !== state.source.plan.effectiveFingerprint) return fail(409);
  const unique = new Map(
    state.installments.map((part) => [part.sourceVersion + "/" + part.lineId, part]),
  );
  const delivery = [];
  for (const part of unique.values()) {
    const { lineId, lineRevision, sourceVersion, installmentID, purpose, currency } = part;
    const itemID = part.itemID ?? state.source.closed.get(installmentID)?.itemID ?? null;
    const line = itemID ? contract.lines.get(itemID) : undefined;
    const archive = itemID ? state.source.archived.get(itemID) : undefined;
    const work = itemID && line ? await workHistory(ctx, itemID, line) : null;
    const approvedSegments = (segments.get(lineId) ?? []).sort((a, b) => a.from - b.from);
    let covered = 0;
    let end = 0;
    for (const segment of approvedSegments) {
      if (!work || segment.from < end || segment.to > work.done || segment.to <= segment.from)
        return fail(503);
      covered += segment.to - segment.from;
      end = segment.to;
    }
    delivery.push({
      lineId,
      lineRevision,
      sourceVersion,
      itemID,
      purpose,
      currency,
      reported: work?.done ?? null,
      unit: work?.unit ?? null,
      uncovered: work ? work.done - covered : null,
      approvedSegments,
      archivedAccepted: archive?.accepted ?? null,
      archivedCancelled: archive?.cancelled ?? null,
    });
  }
  const deposits = new Set(
    [...quote.lines, ...contract.lines.values()]
      .filter((l) => l.paymentArrangement.depositNote?.trim())
      .map((l) => l.lineId),
  );
  return { delivery, deposits };
}

export function refundSource(
  rows: SignedOutflow[],
  state: LedgerState,
  event: number,
  deposits: Set<string>,
) {
  const origin = rows.find((r) => r.event === event)?.cmd;
  if (origin?.action !== "verify-outflow" || origin.hold.kind !== "refund") return fail(503);
  const { approvalID, allocationKey } = origin.hold;
  const approval = rows.find((r) => r.event === approvalID);
  if (approval?.cmd.action !== "approve-refund") return fail(503);
  const entry = approval.cmd.entries.find((e) => e.allocationKey === allocationKey) ?? fail(503);
  const part =
    approval.facts.refunds?.find((r) => r.part.source_key === allocationKey) ?? fail(503);
  const payment = state.payments.find((p) => p.rootID === part.source.root_id) ?? fail(503);
  const payee = payment.payee;
  if (entry.kind === "overpayment")
    return { payee, purpose: "overpayment", lineId: null, depositNoted: false };
  const line =
    state.installments.find(
      (i) => i.installmentID === entry.installmentID && i.lineId === entry.lineId,
    ) ?? fail(503);
  return {
    payee,
    purpose: line.purpose,
    lineId: line.lineId,
    installmentID: entry.installmentID,
    sourceVersion: entry.sourceVersion,
    depositNoted: deposits.has(line.lineId),
  };
}

// Several requests for one allocation describe overlapping demands. Show
// the largest still uncovered request once, without creating a second hold.
export function outstandingReturns(rows: SignedOutflow[], state: LedgerState) {
  const latest = new Map(rows.map((r) => [r.objectID, r]));
  const gaps = new Map<
    string,
    { originalEvents: number[]; amountMinor: string; currency: string; lineId: string }
  >();
  for (const row of latest.values()) {
    if (!("aftercareKey" in row.cmd)) continue;
    for (const gap of gapsForRequest(rows, state, row)) {
      const e = row.cmd.entries.find((e) => e.allocationKey === gap.allocationKey);
      if (!e || e.kind !== "installment") return fail(503);
      const old = gaps.get(gap.allocationKey);
      if (!old || BigInt(old.amountMinor) < gap.amountMinor)
        gaps.set(gap.allocationKey, {
          originalEvents: gap.originalEvents,
          amountMinor: String(gap.amountMinor),
          currency: e.currency,
          lineId: e.lineId,
        });
    }
  }
  return [...gaps.values()];
}

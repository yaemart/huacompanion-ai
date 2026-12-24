import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import { emptyOutflow, refreshCoverage } from "./outflow-balance";
import type { Transfer, TransferConsent } from "../../lib/finance/types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { LedgerState } from "./balances";
import type { Pair } from "./transfer-events";
import { fail } from "./receipts";

// Allocate retained consideration first, in original batch and ordinal order.
// Only original details present at the amendment cut can release any remainder.
export function available(
  payment: LedgerState["payments"][number],
  key: string,
  revision: number,
  retain: bigint,
) {
  for (const [id, d] of payment.details) {
    if (d.installmentID !== payment.details.get(key)?.installmentID || d.revision > revision)
      continue;
    const net = d.amount - d.outflow.R;
    const reserved = retain < net ? retain : net;
    if (id === key) {
      const { R, H, S, J } = d.outflow;
      const free = d.amount - reserved - d.moved - R - H - S - J;
      return free > 0n ? free : 0n;
    }
    retain -= reserved;
  }
  return 0n;
}

// A write validates a disposable projection. Replay uses the exact same arithmetic
// at the event's historical version, before applying subsequent ledger events.
export async function move(
  ctx: DeliveryContext,
  state: LedgerState,
  cmd: TransferConsent | Transfer,
  signed?: Pair[],
  historical = false,
) {
  const { source, payments, installments } = state;
  const conflict = historical ? 503 : 409;
  if (
    source.plan.caseID !== cmd.caseID ||
    source.version !== cmd.termsVersion ||
    source.digest !== cmd.termsDigest ||
    source.plan.effectiveFingerprint !== cmd.effectiveFingerprint ||
    (!historical && (source.cancelled || source.caseRevision !== cmd.expectedCaseRevision))
  )
    return fail(conflict);
  const pairs: Pair[] = [];
  const touched = new Set<(typeof installments)[number]>();
  const changed = new Set<(typeof payments)[number]>();
  for (const e of cmd.entries) {
    const { rows } =
      await ctx.query(sql`SELECT p.*,EXISTS(SELECT 1 FROM finance_adjustment_blocks b WHERE b.root_id=p.root_id) AS blocked
 FROM finance_payer_proofs p WHERE p.payment_key=${e.paymentKey} AND p.customer_id=${cmd.payerCustomerID}`);
    const proof = rows[0];
    const payment = payments.find((p) => p.id === proof?.payment_id);
    if (
      !payment ||
      payment.rootID !== proof.root_id ||
      payment.payerRef !== proof.payer_ref ||
      payment.evidenceEventID !== proof.evidence_event ||
      payment.owner !== cmd.caseID ||
      payment.termsID !== source.termsID
    )
      return fail(historical ? 503 : 403);
    const detail = payment.details.get(e.allocationKey);
    const old = installments.find((i) => i.installmentID === detail?.installmentID);
    const target = installments.find((i) => i.installmentID === e.installmentID);
    const pos = old && source.closed.get(old.installmentID);
    const origin = pos?.sources.find(
      (s) => s.paymentID === payment.id && s.rootID === payment.rootID,
    );
    const amount = BigInt(e.amountMinor);
    if (
      !old ||
      !target ||
      !pos ||
      !origin ||
      !detail ||
      payment.pending ||
      payment.revision !== e.balanceRevision ||
      detail.revision !== e.allocationRevision ||
      source.replacements.get(old.lineId) !== target.lineId ||
      e.lineId !== target.lineId ||
      e.lineRevision !== target.lineRevision ||
      e.installmentRevision !== target.installmentRevision ||
      e.sourceVersion !== target.sourceVersion ||
      !source.plan.lines.some(
        (l) =>
          l.lineId === target.lineId &&
          l.installments.some((i) => i.installmentID === e.installmentID),
      ) ||
      [old, target].some(
        (i) =>
          i.currency !== e.currency ||
          i.purpose !== e.purpose ||
          !same(i.payee, e.payee) ||
          !same(i.beneficiary, e.beneficiary),
      ) ||
      (!historical &&
        (payment.reconciliationHold ||
          proof.blocked ||
          target.blocked ||
          source.closed.has(target.installmentID) ||
          source.blocked.has(pos.itemID))) ||
      installments.some(
        (i) => (i.lineId === old.lineId || i.lineId === target.lineId) && i.H > 0n,
      ) ||
      amount > target.topUp ||
      amount > available(payment, e.allocationKey, origin.revision, BigInt(origin.retained))
    )
      return fail(conflict);
    const creditKey = signed ? signed[pairs.length]?.creditKey : randomUUID();
    if (!creditKey || payment.details.has(creditKey)) return fail(conflict);
    const debit = old.installmentID;
    const credit = target.installmentID;
    const moved = (payment.moved.get(debit) ?? 0n) + amount;
    if (
      moved > BigInt(origin.assigned) - BigInt(origin.retained) ||
      (payment.amounts.get(debit) ?? 0n) < amount
    )
      return fail(conflict);
    payment.moved.set(debit, moved);
    detail.moved += amount;
    payment.amounts.set(debit, (payment.amounts.get(debit) ?? 0n) - amount);
    payment.amounts.set(credit, (payment.amounts.get(credit) ?? 0n) + amount);
    payment.details.set(creditKey, {
      installmentID: credit,
      amount,
      moved: 0n,
      revision: payment.revision + 1,
      transferred: true,
      outflow: emptyOutflow(),
    });
    // In a live projection this pending remainder is already frozen. Historical
    // replay applies the amendment cut after all transfers have been rebuilt.
    if (!historical) {
      if (old.pendingReview < amount || old.frozen < amount) return fail(conflict);
      old.pendingReview -= amount;
      old.frozen -= amount;
    }
    old.assigned -= amount;
    target.assigned += amount;
    for (const part of [old, target]) {
      touched.add(part);
      refreshCoverage(part);
    }
    changed.add(payment);
    pairs.push({
      paymentKey: e.paymentKey,
      detail: e.allocationKey,
      creditKey,
      transferred: !!detail.transferred,
      debit,
      credit,
      amount: e.amountMinor,
      paymentID: payment.id,
      rootID: payment.rootID,
      evidence: payment.evidenceEventID,
    });
  }
  for (const p of changed) p.revision++;
  const lines = new Set([...touched].map((p) => p.lineId));
  for (const part of installments) {
    if (lines.has(part.lineId)) part.lineRevision++;
    if (touched.has(part)) part.installmentRevision++;
  }
  return pairs;
}

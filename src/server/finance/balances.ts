import { dayHolds } from "./day-receipts";
import { movementEvent } from "./transfer-events";
import { move } from "./transfer-balance";
import { isDeepStrictEqual as same } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import { coverage } from "../../lib/finance/coverage";
import { dueInstallments, type Terms } from "../../lib/finance/terms";
import type { Allocate } from "../../lib/finance/types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { allocationSource, verifiedPayments } from "./allocation-source";
import { allocationCommand, verifyAllocation } from "./allocation-receipts";
import { checkedAdjustment, type Request } from "./adjustment-receipts";
import { digestCommand } from "../../lib/finance/digest";
import { fail } from "./receipts";

type Source = NonNullable<Awaited<ReturnType<typeof allocationSource>>>;
type Payments = Awaited<ReturnType<typeof verifiedPayments>>;

// P3a has no refund, remittance or hold writers. Reject later ledger versions until
// these facts can be read from their own authenticated sources in the same transaction.
function covered(amount: bigint, assigned: bigint) {
  return coverage(amount, [{ A: assigned, R: 0n, H: 0n, S: 0n, J: 0n }]);
}

function schedule(source: Source) {
  const { items, blocked, now } = source;
  const seen = new Set<string>();
  return source.versions.flatMap(({ plan, signedAt }) =>
    plan.lines.flatMap((line) => {
      if (seen.has(line.lineId)) return [];
      seen.add(line.lineId);
      const { lineId, sourceVersion, payee, beneficiary, currency, purpose } = line;
      const itemID = items.get(lineId) ?? null;
      const due = new Set(dueInstallments(line, { signedAt, now, node: "schedule" }));
      return line.installments.map((part) => {
        const amount = BigInt(part.amountMinor);
        return {
          lineId,
          sourceVersion,
          payee,
          beneficiary,
          currency,
          purpose,
          itemID,
          installmentID: part.installmentID,
          lineRevision: 1,
          installmentRevision: 1,
          amount,
          assigned: 0n,
          frozen: 0n,
          pendingReview: 0n,
          retained: 0n,
          blocked: itemID !== null && blocked.has(itemID),
          dueAtSchedule: due.has(part),
          node: part.node,
          deadline: part.deadline,
          ...covered(amount, 0n),
        };
      });
    }),
  );
}
type Schedule = ReturnType<typeof schedule>;
export type LedgerState = { source: Source; payments: Payments; installments: Schedule };

// Rebuild signed history and validate a proposed batch with identical arithmetic.
// Revisions advance once per affected line / installment, even for a split batch.
export function applyBatch(state: LedgerState, cmd: Allocate, historical = false) {
  const { source, payments, installments } = state;
  const conflict = historical ? 503 : 409;
  const payment = payments.find((p) => p.id === cmd.objectID);
  if (
    !payment ||
    payment.owner !== cmd.caseID ||
    payment.termsID !== source.termsID ||
    !same(payment.payee, cmd.entries[0].payee)
  )
    return fail(historical ? 503 : 404);
  if (
    (!historical && payment.reconciliationHold) ||
    payment.pending !== null ||
    cmd.caseID !== source.plan.caseID ||
    cmd.termsVersion !== source.version ||
    cmd.termsDigest !== source.digest ||
    cmd.effectiveFingerprint !== source.plan.effectiveFingerprint ||
    payment.revision !== cmd.expectedRevision ||
    (!historical && (source.cancelled || cmd.expectedCaseRevision !== source.caseRevision))
  )
    return fail(conflict);
  const touched = new Set<Schedule[number]>();
  const lines = new Set<string>();
  const items = cmd.entries.map((e) => {
    const part = installments.find((p) => p.installmentID === e.installmentID);
    const amount = BigInt(e.amountMinor);
    if (
      !part ||
      part.lineId !== e.lineId ||
      part.sourceVersion !== e.sourceVersion ||
      part.lineRevision !== e.lineRevision ||
      part.installmentRevision !== e.installmentRevision ||
      part.currency !== e.currency ||
      payment.currency !== e.currency ||
      part.purpose !== e.purpose ||
      !same(part.payee, e.payee) ||
      !same(part.beneficiary, e.beneficiary) ||
      (!historical && part.blocked) ||
      !source.plan.lines.some(
        (l) =>
          l.lineId === part.lineId &&
          l.installments.some((i) => i.installmentID === part.installmentID),
      ) ||
      amount > payment.unallocated ||
      amount > part.topUp
    )
      return fail(conflict);
    if (payment.details.has(e.sourceDetailID)) return fail(conflict);
    payment.details.set(e.sourceDetailID, {
      installmentID: e.installmentID,
      revision: payment.revision + 1,
      amount,
      moved: 0n,
    });
    payment.unallocated -= amount;
    payment.assigned += amount;
    part.assigned += amount;
    payment.amounts.set(e.installmentID, (payment.amounts.get(e.installmentID) ?? 0n) + amount);
    Object.assign(part, covered(part.amount, part.assigned));
    touched.add(part);
    lines.add(part.lineId);
    return part.itemID;
  });
  payment.revision++;
  for (const part of installments) {
    if (lines.has(part.lineId)) part.lineRevision++;
    if (touched.has(part)) part.installmentRevision++;
  }
  return { items, rootID: payment.rootID };
}

function summarize(plan: Terms, payments: Payments, parts: Schedule) {
  const payees = new Map([...plan.lines, ...parts].map((l) => [JSON.stringify(l.payee), l.payee]));
  return Array.from(payees.values(), (payee) => {
    const currency = plan.currency;
    const matches = (p: { payee: typeof payee; currency: string }) =>
      same(payee, p.payee) && currency === p.currency;
    const rows = parts.filter(matches);
    const incoming = payments.filter(matches);
    const unallocated = incoming.reduce((s, p) => s + p.unallocated, 0n);
    const verified = incoming.reduce((s, p) => s + p.principal, 0n);
    const gap = rows.reduce((s, r) => s + r.gap, 0n);
    const frozen = rows.reduce((s, r) => s + r.frozen, 0n);
    const assigned = verified - unallocated - frozen;
    const excess = unallocated + frozen > gap ? unallocated + frozen - gap : 0n;
    const status = gap > 0n ? (assigned ? "partial" : "unpaid") : excess ? "overpaid" : "paid";
    const total = (purpose: Schedule[number]["purpose"]) =>
      rows.filter((r) => r.purpose === purpose).reduce((s, r) => s + r.assigned - r.frozen, 0n);
    return {
      payee,
      currency,
      status,
      verified,
      frozen,
      assigned,
      unallocated,
      excess,
      gap,
      huaCash: payee.kind === "company" ? verified : 0n,
      service: total("service"),
      deposits: total("deposit"),
      collections: total("collection"),
      direct: total("direct"),
    };
  });
}

export async function readBalances(ctx: DeliveryContext, caseID: number, termsID?: number) {
  const source = await allocationSource(ctx, caseID);
  if (!source) return { status: "unknown" as const, groups: [], payments: [], installments: [] };
  if (termsID !== undefined && source.termsID !== termsID) return fail(409);
  const version = await ctx.query(
    sql`SELECT name,
         to_regclass('public.finance_allocations') IS NOT NULL
         AND to_regclass('public.finance_allocation_batches') IS NOT NULL
         AND to_regclass('public.finance_payment_roots') IS NOT NULL
         AND to_regclass('public.finance_adjustments') IS NOT NULL
         AND to_regclass('public.finance_adjustment_audits') IS NOT NULL
         AND to_regclass('public.finance_adjustment_blocks') IS NOT NULL
         AND to_regclass('public.finance_transfer_events') IS NOT NULL
         AND to_regclass('public.finance_reconciliations') IS NOT NULL
         AND to_regclass('public.finance_evidence_reads') IS NOT NULL
         AND to_regclass('public.finance_transfer_pairs') IS NOT NULL
         AND to_regclass('public.finance_payer_proofs') IS NOT NULL
         AND to_regclass('public.finance_amendments') IS NOT NULL
         AND to_regclass('public.finance_amendment_approvals') IS NOT NULL
         AND to_regclass('public.finance_payment_evidence') IS NOT NULL
         AND NOT EXISTS(SELECT FROM public.finance_outflows) AS ready
       FROM payload_migrations WHERE name LIKE '%\\_finance\\_%' ORDER BY name DESC LIMIT 1`,
  );
  if (
    version.rows[0]?.name !== "20261223_210000_finance_outflows" ||
    version.rows[0].ready !== true
  )
    return fail(503);
  const history = await verifiedPayments(ctx, caseID);
  const holds = await dayHolds(ctx, caseID);
  for (const payment of history) payment.reconciliationHold = holds.has(payment.id);
  const installments = schedule(source);
  await replay(ctx, source, history, installments);
  const payments = history.filter((p) => p.owner === caseID && p.termsID === source.termsID);
  for (const part of installments) {
    // A pending disposition suspends use without changing the accounting entries.
    if (part.blocked) {
      part.free = 0n;
      part.transferable = 0n;
    }
    const pos = source.closed.get(part.installmentID);
    if (!pos) continue;
    // Seal only the cancelled remainder. Later allocations may still satisfy
    // the signed retained obligation, including deferred or partial payments.
    part.amount = BigInt(pos.amount);
    part.pendingReview =
      BigInt(pos.pendingReview) -
      payments.reduce((total, p) => total + (p.moved.get(part.installmentID) ?? 0n), 0n);
    if (part.pendingReview < 0n) return fail(503);
    part.retained = part.assigned - part.pendingReview;
    if (
      part.itemID !== pos.itemID ||
      part.lineId !== pos.lineId ||
      part.retained < BigInt(pos.retained) ||
      part.retained > part.amount
    )
      return fail(503);
    let pendingFrozen = 0n;
    for (const entry of pos.sources) {
      const payment = payments.find((p) => p.id === entry.paymentID);
      if (
        !payment ||
        payment.rootID !== entry.rootID ||
        (payment.amounts.get(part.installmentID) ?? 0n) +
          (payment.moved.get(part.installmentID) ?? 0n) <
          BigInt(entry.assigned)
      )
        return fail(503);
      if (payment.pending)
        pendingFrozen +=
          BigInt(entry.assigned) -
          BigInt(entry.retained) -
          (payment.moved.get(part.installmentID) ?? 0n);
    }
    // replay() already froze the whole of each payment under correction.
    part.frozen += part.pendingReview - pendingFrozen;
    part.topUp = part.amount - part.retained;
    part.blocked ||= part.topUp === 0n;
    part.gap = part.amount - (part.assigned - part.frozen);
    part.free = 0n;
    part.transferable = 0n;
  }
  const state = { source, payments, installments };
  return {
    status: "known" as const,
    ...state,
    groups: summarize(source.plan, payments, installments),
  };
}

export async function readCoverage(ctx: DeliveryContext, caseID: number, termsID: number) {
  const state = await readBalances(ctx, caseID, termsID);
  if (state.status === "unknown") return fail(503);
  return state.installments;
}

// Releases invalidate old line versions. Freezing affects coverage immediately but
// keeps the original amounts reserved until a signed decision resolves the request.
function release(payment: Payments[number], parts: Schedule) {
  const touched = new Set<string>();
  for (const part of parts) {
    const amount = payment.amounts.get(part.installmentID);
    if (!amount) continue;
    part.assigned -= amount;
    part.installmentRevision++;
    touched.add(part.lineId);
    Object.assign(part, covered(part.amount, part.assigned));
  }
  for (const part of parts) if (touched.has(part.lineId)) part.lineRevision++;
  payment.details.clear();
  payment.moved.clear();
  payment.amounts.clear();
  payment.assigned = 0n;
  payment.unallocated = payment.principal;
}

async function replay(
  ctx: DeliveryContext,
  source: Source,
  payments: Payments,
  installments: Schedule,
) {
  const ids = "{" + payments.map((p) => p.id).join(",") + "}";
  const transfers = await ctx.query(sql`SELECT e.id,t.event_id FROM finance_events e
 FULL JOIN finance_transfer_events t ON t.event_id=e.id
 WHERE (t.case_id=${source.plan.caseID} OR EXISTS(
 SELECT 1 FROM finance_transfer_pairs x JOIN finance_payer_proofs p ON x.payment_key=p.payment_key
 WHERE x.event_id=t.event_id AND p.payment_id=ANY(${ids}::integer[]))
 OR (t.event_id IS NULL AND e.action IN ('transfer','authorize-transfer','revoke-transfer')))
 ORDER BY e.id`);
  if (!payments.length && !transfers.rows.length) return;
  // Both directions are needed: missing receipts must never free principal, and
  // a missing fact must never turn a completed correction into a pending one.
  const { rows } = await ctx.query(sql`WITH receipts AS (
 SELECT event_id,object_id,action FROM finance_receipts WHERE object_id=ANY(${ids}::integer[])
 AND action IN ('allocate','request-correction','review-correction')
 ), history AS (
 SELECT event_id,payment_id,command FROM finance_allocation_batches WHERE payment_id=ANY(${ids}::integer[])
 UNION ALL SELECT event_id,payment_id,command FROM finance_adjustments WHERE payment_id=ANY(${ids}::integer[])
 ) SELECT r.event_id,r.action,h.payment_id,h.command FROM receipts r FULL JOIN history h USING(event_id)
 ORDER BY r.event_id`);
  const requests = new Map<number, Request>();
  for (const t of transfers.rows) {
    if (!t.event_id || !t.id) return fail(503);
    rows.push({ event_id: t.id, action: "movement" });
  }
  rows.sort((a, b) => Number(a.event_id) - Number(b.event_id));
  for (const row of rows) {
    if (row.action === "movement") {
      const { cmd, terms, snapshot } = await movementEvent(ctx, Number(row.event_id));
      if (cmd.action === "transfer" && cmd.caseID !== source.plan.caseID) {
        // Reassignment leaves a shared payment history, not a shared installment schedule.
        const affected = new Set<Payments[number]>();
        for (const [i, pair] of snapshot.pairs.entries()) {
          const payment = payments.find((p) => p.id === pair.paymentID);
          if (!payment) continue;
          if (
            payment.owner !== cmd.caseID ||
            payment.termsID !== terms ||
            payment.pending ||
            payment.rootID !== pair.rootID ||
            payment.evidenceEventID !== pair.evidence ||
            payment.revision !== cmd.entries[i]?.balanceRevision
          )
            return fail(503);
          affected.add(payment);
        }
        if (!affected.size) return fail(503);
        for (const p of affected) p.revision++;
        continue;
      }
      if (terms !== source.termsID || cmd.caseID !== source.plan.caseID) return fail(503);
      if (cmd.action === "transfer") {
        const revision = source.versions.find((v) => v.version === cmd.termsVersion);
        if (!revision) return fail(503);
        const pairs = await move(
          ctx,
          { source: { ...source, ...revision }, payments, installments },
          cmd,
          snapshot.pairs,
          true,
        );
        if (!same(pairs, snapshot.pairs)) return fail(503);
        for (const p of payments)
          if (pairs.some((pair) => pair.paymentID === p.id)) p.events.push(Number(row.event_id));
      }
      continue;
    }
    const payment = payments.find((p) => p.id === row.payment_id);
    if (!payment || !row.event_id || !row.command) return fail(503);
    const event = Number(row.event_id);
    payment.events.push(event);
    const local = payment.owner === source.plan.caseID && payment.termsID === source.termsID;
    if (row.action === "allocate") {
      const cmd = allocationCommand(row.command);
      await verifyAllocation(ctx, cmd, event);
      if (
        payment.pending ||
        payment.owner !== cmd.caseID ||
        payment.revision !== cmd.expectedRevision
      )
        return fail(503);
      if (local) {
        const revision = source.versions.find((v) => v.version === cmd.termsVersion);
        if (!revision) return fail(503);
        applyBatch({ source: { ...source, ...revision }, payments, installments }, cmd, true);
      } else {
        // Another case's installments never enter this projection.
        for (const entry of cmd.entries) {
          payment.assigned += BigInt(entry.amountMinor);
          payment.unallocated -= BigInt(entry.amountMinor);
        }
        if (payment.unallocated < 0n) return fail(503);
        payment.revision++;
      }
      continue;
    }
    const { cmd, snapshot, requestEvent } = await checkedAdjustment(ctx, event);
    if (
      cmd.objectID !== payment.id ||
      payment.revision !== cmd.expectedRevision ||
      cmd.caseID !== payment.owner ||
      snapshot.rootID !== payment.rootID ||
      snapshot.termsID !== payment.termsID ||
      snapshot.previousMove !== payment.previousMove
    )
      return fail(503);
    payment.revision++;
    if (cmd.action === "request-correction") {
      if (payment.pending || cmd.originalEventID !== payment.originalEventID) return fail(503);
      payment.pending = event;
      requests.set(event, cmd);
      continue;
    }
    const request = requestEvent && requests.get(requestEvent);
    if (
      !request ||
      payment.pending !== requestEvent ||
      cmd.requestDigest !== digestCommand(request)
    )
      return fail(503);
    payment.pending = null;
    if (cmd.decision === "reject") continue;
    const change = request.change;
    if (change.kind === "amend-evidence") {
      payment.evidenceEventID = event;
      continue;
    }
    if (change.kind === "reassign" || BigInt(change.amountMinor) === payment.principal)
      release(payment, local ? installments : []);
    if (change.kind === "reassign") {
      if (!snapshot.targetTermsID) return fail(503);
      payment.previousMove = event;
      payment.owner = change.targetCaseID;
      payment.termsID = snapshot.targetTermsID;
    } else {
      const amount = BigInt(change.amountMinor);
      if (amount > payment.unallocated || change.currency !== payment.currency) return fail(503);
      payment.principal -= amount;
      payment.unallocated -= amount;
    }
  }
  for (const p of payments) {
    if (
      p.owner !== p.current.caseID ||
      p.termsID !== p.current.termsID ||
      p.previousMove !== p.current.event
    )
      return fail(503);
    if (!p.pending || p.owner !== source.plan.caseID || p.termsID !== source.termsID) continue;
    for (const part of installments) {
      part.frozen += p.amounts.get(part.installmentID) ?? 0n;
      Object.assign(
        part,
        coverage(part.amount, [{ A: part.assigned, H: part.frozen, R: 0n, S: 0n, J: 0n }]),
      );
    }
  }
}

// Verified cash and corrected ownership share the same destination checks.
// A retired installment accepts only the outstanding retained consideration.
export function acceptsPayment(
  state: Extract<Awaited<ReturnType<typeof readBalances>>, { status: "known" }>,
  payment: Pick<Schedule[number], "payee" | "currency">,
) {
  return (
    !state.source.cancelled &&
    state.installments.some(
      (part) =>
        !part.blocked &&
        part.amount > 0n &&
        part.currency === payment.currency &&
        same(part.payee, payment.payee) &&
        (!state.source.closed.has(part.installmentID) || part.topUp > 0n),
    )
  );
}

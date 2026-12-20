import { isDeepStrictEqual as same } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import { coverage } from "../../lib/finance/coverage";
import { dueInstallments, type Terms } from "../../lib/finance/terms";
import type { Allocate } from "../../lib/finance/types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { allocationSource, verifiedPayments } from "./allocation-source";
import { allocationCommand, verifyAllocation } from "./allocation-receipts";
import { fail } from "./receipts";

type Source = NonNullable<Awaited<ReturnType<typeof allocationSource>>>;
type Payments = Awaited<ReturnType<typeof verifiedPayments>>;

// P3a has no refund, remittance or hold writers. Reject later ledger versions until
// these facts can be read from their own authenticated sources in the same transaction.
function covered(amount: bigint, assigned: bigint) {
  return coverage(amount, [{ A: assigned, R: 0n, H: 0n, S: 0n, J: 0n }]);
}

function schedule(source: Source) {
  const { plan, items, blocked, signedAt, now } = source;
  return plan.lines.flatMap((line) => {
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
        blocked: itemID !== null && blocked.has(itemID),
        dueAtSchedule: due.has(part),
        node: part.node,
        deadline: part.deadline,
        ...covered(amount, 0n),
      };
    });
  });
}
type Schedule = ReturnType<typeof schedule>;

// Rebuild signed history and validate a proposed batch with identical arithmetic.
// Revisions advance once per affected line / installment, even for a split batch.
export function applyBatch(
  state: { source: Source; payments: Payments; installments: Schedule },
  cmd: Allocate,
  historical = false,
) {
  const { source, payments, installments } = state;
  const conflict = historical ? 503 : 409;
  const payment = payments.find((p) => p.id === cmd.objectID);
  if (!payment || !same(payment.payee, cmd.entries[0].payee)) return fail(historical ? 503 : 404);
  if (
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
      amount > payment.unallocated ||
      amount > part.topUp
    )
      return fail(conflict);
    payment.unallocated -= amount;
    payment.assigned += amount;
    part.assigned += amount;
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
  const payees = new Map(plan.lines.map((l) => [JSON.stringify(l.payee), l.payee]));
  return Array.from(payees.values(), (payee) => {
    const currency = plan.currency;
    const matches = (p: { payee: typeof payee; currency: string }) =>
      same(payee, p.payee) && currency === p.currency;
    const rows = parts.filter(matches);
    const incoming = payments.filter(matches);
    const unallocated = incoming.reduce((s, p) => s + p.unallocated, 0n);
    const verified = incoming.reduce((s, p) => s + p.principal, 0n);
    const gap = rows.reduce((s, r) => s + r.gap, 0n);
    const assigned = verified - unallocated;
    const excess = unallocated > gap ? unallocated - gap : 0n;
    const status = gap > 0n ? (assigned ? "partial" : "unpaid") : excess ? "overpaid" : "paid";
    const total = (purpose: Schedule[number]["purpose"]) =>
      rows.filter((r) => r.purpose === purpose).reduce((s, r) => s + r.assigned, 0n);
    return {
      payee,
      currency,
      status,
      verified,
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
         AND to_regclass('public.finance_payment_evidence') IS NOT NULL AS ready
       FROM payload_migrations WHERE name LIKE '%\\_finance\\_%' ORDER BY name DESC LIMIT 1`,
  );
  if (
    version.rows[0]?.name !== "20261220_200000_finance_allocations" ||
    version.rows[0].ready !== true
  )
    return fail(503);
  const payments = await verifiedPayments(ctx, caseID, source.termsID);
  const installments = schedule(source);
  const state = { source, payments, installments };
  // Check both sides. Starting from receipts alone would silently free principal
  // if the final batch lost its receipt. Starting from batches alone hides a lost batch.
  const { rows } = await ctx.query(sql`WITH receipts AS (
    SELECT r.event_id FROM finance_receipts r JOIN finance_payment_assignments a ON a.payment_id=r.object_id
    WHERE a.case_id=${caseID} AND a.terms_id=${source.termsID} AND r.action='allocate'
  ), batches AS (
    SELECT id,event_id,command FROM finance_allocation_batches WHERE case_id=${caseID} AND terms_id=${source.termsID}
  ) SELECT r.event_id,b.command FROM receipts r FULL JOIN batches b USING(event_id) ORDER BY b.id`);
  for (const row of rows) {
    if (!row.event_id || !row.command) return fail(503);
    const cmd = allocationCommand(row.command);
    await verifyAllocation(ctx, cmd, Number(row.event_id));
    applyBatch(state, cmd, true);
  }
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

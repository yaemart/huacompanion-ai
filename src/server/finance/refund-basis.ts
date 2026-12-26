import { sql } from "@payloadcms/db-postgres";
import { coverage } from "../../lib/finance/coverage";
import type { OutflowCommand } from "../../lib/finance/types";
import { readQuoteV3Stored } from "../business/quote-v3-storage";
import { nativeDecisions } from "../delivery/decision-evidence";
import { decisionSeal } from "../delivery/decision-transaction";
import { effectiveContract } from "../delivery/effective-contract";
import { measure, workHistory } from "../delivery/execution";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { latest } from "../delivery/resources";
import { readBalances, type LedgerState } from "./balances";
import { fail } from "./receipts";
import { available } from "./transfer-balance";

export type RefundCommand = Extract<
  OutflowCommand,
  {
    action:
      | "request-refund"
      | "request-refund-for-case"
      | "propose-refund"
      | "agree-refund"
      | "reject-refund";
  }
>;
type Entry = RefundCommand["entries"][number];
type Payment = LedgerState["payments"][number];

// Only intake may include already remitted principal. Later steps require returned funds.
export function refundSourceLimit(
  state: LedgerState,
  payment: Payment,
  key: string,
  requestOnly: boolean,
) {
  const d = payment.details.get(key);
  if (!d) return 0n;
  const part = state.installments.find((i) => i.installmentID === d.installmentID);
  const { free } = coverage(0n, [{ A: d.amount - d.moved, ...d.outflow }]);
  const ceiling = free + (requestOnly && part?.purpose === "collection" ? d.outflow.S : 0n);
  const closed = state.source.closed.get(d.installmentID);
  if (closed) {
    const origin = closed.sources.find(
      (s) => s.paymentID === payment.id && s.rootID === payment.rootID,
    );
    if (!origin) return 0n;
    const transferable = available(payment, key, origin.revision, BigInt(origin.retained));
    return transferable < ceiling ? transferable : ceiling;
  }
  return ceiling;
}

async function paymentSource(
  ctx: DeliveryContext,
  state: LedgerState,
  e: Entry,
  requestOnly: boolean,
) {
  const proof = (
    await ctx.query(
      sql`SELECT root_id,customer_id FROM finance_payer_proofs WHERE payment_key=${e.paymentKey}`,
    )
  ).rows[0];
  const payment = state.payments.find((p) => p.rootID === proof?.root_id);
  if (!payment) return fail(404);
  if (payment.revision !== e.balanceRevision || payment.pending || payment.reconciliationHold)
    return fail(409);
  const d = payment.details.get(e.allocationKey);
  if (e.kind === "installment") {
    const part = state.installments.find((i) => i.installmentID === e.installmentID);
    if (
      !d ||
      !part ||
      d.installmentID !== part.installmentID ||
      d.revision !== e.allocationRevision ||
      part.lineRevision !== e.lineRevision ||
      part.installmentRevision !== e.installmentRevision ||
      part.sourceVersion !== e.sourceVersion ||
      part.lineId !== e.lineId ||
      refundSourceLimit(state, payment, e.allocationKey, requestOnly) < BigInt(e.amountMinor)
    )
      return fail(409);
  } else if (
    e.allocationRevision !== payment.revision ||
    BigInt(e.amountMinor) > payment.unallocated
  )
    return fail(409);
  return {
    rootID: payment.rootID,
    customerID: Number(proof.customer_id),
    transferred: !!d?.transferred,
    origin: e.kind === "installment" ? e.lineId : e.paymentKey,
    entry: e,
  };
}

// Count all installments on the original line even if this proposal selects a subset.
function lineBalance(state: LedgerState, origin: string) {
  const ids = new Set(
    state.installments.filter((i) => i.lineId === origin).map((i) => i.installmentID),
  );
  const parts = state.payments.flatMap((p) =>
    [...p.details].flatMap(([key, d]) =>
      ids.has(d.installmentID)
        ? [{ rootID: p.rootID, sourceDetailID: key, A: d.amount - d.moved, ...d.outflow }]
        : [],
    ),
  );
  return parts;
}

function excess(payment: Payment, entry: Entry) {
  const held = [...payment.surplus.values()];
  return [
    {
      rootID: payment.rootID,
      sourceDetailID: entry.allocationKey,
      A: payment.unallocated + held.reduce((v, p) => v + p.A, 0n),
      R: held.reduce((v, p) => v + p.R, 0n),
      H: held.reduce((v, p) => v + p.H, 0n),
      S: 0n,
      J: 0n,
    },
  ];
}

export async function checkedRefundSources(
  ctx: DeliveryContext,
  state: LedgerState,
  origin: string,
  rootID: number,
  entry: Entry,
) {
  const payment = state.payments.find((p) => p.rootID === rootID) ?? fail(409);
  const surplus = entry.kind === "overpayment";
  const parts = surplus ? excess(payment, entry) : lineBalance(state, origin);
  // Pending corrections and unresolved evidence on a sibling payment also
  // affect the principal behind this shared entitlement.
  const roots = new Set(parts.map((p) => p.rootID));
  if (state.payments.some((p) => roots.has(p.rootID) && (p.pending || p.reconciliationHold)))
    return fail(409);
  const blocks = await ctx.query(sql`SELECT 1 FROM finance_adjustment_blocks
      WHERE root_id=ANY(${"{" + [...roots].join(",") + "}"}::integer[]) LIMIT 1`);
  if (blocks.rows.length) return fail(409);
  if (!roots.has(rootID)) return fail(409);
  return parts;
}

async function refundContext(ctx: DeliveryContext, state: LedgerState) {
  const { source } = state;
  const quote = await readQuoteV3Stored(ctx.p, ctx.req, source.plan.quoteID);
  const contract = await effectiveContract(ctx, quote);
  const decisions = await nativeDecisions(ctx, source.plan.caseID);
  return { quote, contract, decisions };
}

async function liveLine(
  ctx: DeliveryContext,
  state: LedgerState,
  context: Awaited<ReturnType<typeof refundContext>>,
  entry: Entry,
  origin: string,
  termsVersion: number,
) {
  const { quote, contract, decisions } = context;
  const { source } = state;
  const surplus = entry.kind === "overpayment";
  if (surplus && termsVersion !== source.version) return fail(409);
  const planLine = source.versions.flatMap((v) => v.plan.lines).find((l) => l.lineId === origin);
  const itemID =
    source.items.get(origin) ??
    source.closed.get(entry.kind === "installment" ? entry.installmentID : "")?.itemID;
  const frozen =
    (itemID && contract.lines.get(itemID)) || quote.lines.find((l) => l.lineId === origin);
  if (!surplus && (!planLine || !frozen || planLine.refundTermsVersion !== termsVersion))
    return fail(409);
  const position = itemID ? await latest(ctx, itemID) : null;
  const decision = itemID ? decisions.get(itemID) : undefined;
  const work = itemID && frozen ? await workHistory(ctx, itemID, frozen) : null;
  const quantity = frozen ? measure(frozen) : { unit: "payment", total: 1 };
  const done = work?.done ?? 0;
  const revision = itemID ? (position?.revision ?? 1) : null;
  // Replenishing a refunded installment cannot draw on an unpaid sibling's face value.
  // Use the signed original schedule even after an amendment reduces the obligation.
  const originalMinor = planLine?.installments.reduce((total, term) => {
    const part = state.installments.find(
      (i) => i.lineId === origin && i.installmentID === term.installmentID,
    );
    if (!part) return fail(503);
    const face = BigInt(term.amountMinor);
    return total + (part.assigned < face ? part.assigned : face);
  }, 0n);
  return { planLine, itemID, decision, quantity, done, revision, originalMinor };
}

// H already includes this approved part. Check the entire remaining entitlement
// without charging this part a second time. A closed installment can still owe a refund.
export async function recheckRefundStart(
  ctx: DeliveryContext,
  state: LedgerState,
  basis: RefundBasis,
  source: RefundBasis["sources"][number],
  deductions: bigint,
) {
  const { origin, rootID, entry } = source;
  const parts = await checkedRefundSources(ctx, state, origin, rootID, entry);
  const context = await refundContext(ctx, state);
  const live = await liveLine(ctx, state, context, entry, origin, basis.refundTermsVersion);
  const approved = basis.lines.find((l) => l.origin === origin) ?? fail(503);
  if (
    live.decision?.kind === "dispute" ||
    (live.itemID && context.contract.paused.has(live.itemID)) ||
    live.done !== approved.done ||
    live.quantity.unit !== approved.unit ||
    live.quantity.total - live.done !== approved.remaining
  )
    return fail(409);
  const gross = parts.reduce((n, p) => n + p.A, 0n);
  const used = parts.reduce((n, p) => n + p.R + p.H, deductions);
  if (used > gross || (live.originalMinor !== undefined && used > live.originalMinor))
    return fail(409);
}

export async function refundBasis(ctx: DeliveryContext, cmd: RefundCommand) {
  const state = await readBalances(ctx, cmd.caseID);
  if (state.status !== "known") return fail(503);
  const { source } = state;
  const context = await refundContext(ctx, state);
  const { contract } = context;
  const owner = (
    await ctx.query(
      sql`SELECT i.owner_id FROM service_cases c JOIN inquiries i ON i.id=c.inquiry_id WHERE c.id=${cmd.caseID}`,
    )
  ).rows[0]?.owner_id;
  if (!owner || contract.fingerprint !== cmd.effectiveFingerprint) return fail(409);
  const sources = [];
  for (const entry of cmd.entries)
    sources.push(
      await paymentSource(
        ctx,
        state,
        entry,
        cmd.action === "request-refund" || cmd.action === "request-refund-for-case",
      ),
    );
  const customerID = sources[0].customerID;
  if (sources.some((s) => s.customerID !== customerID)) return fail(409);
  const lines = [];
  for (const origin of new Set(sources.map((s) => s.origin))) {
    const selected = sources.filter((s) => s.origin === origin);
    const { entry, rootID } = selected[0];
    const surplus = entry.kind === "overpayment";
    if (surplus && selected.length !== 1) return fail(409);
    const { planLine, itemID, decision, quantity, done, revision, originalMinor } = await liveLine(
      ctx,
      state,
      context,
      entry,
      origin,
      cmd.refundTermsVersion,
    );
    for (const { entry: e } of selected) {
      if (
        e.kind === "installment" &&
        (e.itemKey !== (itemID ? origin : null) || e.itemRevision !== revision)
      )
        return fail(409);
    }
    const parts = await checkedRefundSources(ctx, state, origin, rootID, entry);
    const asText = parts
      .map((p) => ({
        sourceDetailID: p.sourceDetailID,
        A: String(p.A),
        R: String(p.R),
        H: String(p.H),
        S: String(p.S),
        J: String(p.J),
      }))
      .sort((a, b) => a.sourceDetailID.localeCompare(b.sourceDetailID));
    const retained = [...source.closed.values()]
      .filter((c) => c.lineId === origin)
      .reduce((n, c) => n + BigInt(c.amount), 0n);
    lines.push({
      origin,
      surplus,
      shared: parts.some((p) => !selected.some((s) => s.rootID === p.rootID)),
      parts: asText,
      ...(!surplus && originalMinor !== undefined ? { originalMinor: String(originalMinor) } : {}),
      retainedFloor: String(retained),
      unit: quantity.unit,
      done,
      remaining: quantity.total - done,
      disputed: decision?.kind === "dispute" || !!(itemID && contract.paused.has(itemID)),
      decision: decision?.kind ?? null,
      decisionVersion: decision?.sequence ?? 0,
      revision,
      publicNote: planLine?.publicNote ?? "Original overpayment",
      requestedMinor: String(selected.reduce((n, s) => n + BigInt(s.entry.amountMinor), 0n)),
    });
  }
  const basis = {
    owner: Number(owner),
    customerID,
    caseID: cmd.caseID,
    caseRevision: source.caseRevision,
    termsDigest: source.digest,
    fingerprint: contract.fingerprint,
    refundTermsVersion: cmd.refundTermsVersion,
    aftercareKey: cmd.aftercareKey,
    aftercareRevision: cmd.aftercareRevision,
    sources,
    lines,
  };
  return { ...basis, digest: decisionSeal(ctx.p, "refund-basis-v1", [basis]) };
}

export type RefundBasis = Awaited<ReturnType<typeof refundBasis>>;

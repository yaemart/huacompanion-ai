import { sql } from "@payloadcms/db-postgres";
import { normalizeReference } from "../../lib/finance/reference";
import { catalogInstant, quoteLocalTime } from "../../lib/quote-time";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { readBalances } from "./balances";
import type { Day, Match } from "./daily-report";
import { signedOutflows, type SignedOutflow } from "./outflow-history";
import { project } from "./settlement-position";
import { fail } from "./receipts";

type Ledger = Awaited<ReturnType<typeof readBalances>>;
type Command = SignedOutflow["cmd"];
type Hold = Extract<Command, { action: "start-outflow" }>["hold"];
export type Portion = { kind: string; amountMinor: string; paymentID?: number; payableID?: number };
function portions(
  rows: SignedOutflow[],
  state: Ledger,
  hold: Hold,
  provider: number,
  returned?: { allocationKey: string; amountMinor: number },
): Portion[] {
  const approval = rows.find((r) => r.event === hold.approvalID) ?? fail(503);
  if (hold.kind === "refund") {
    const source =
      approval.facts.refunds?.find(
        ({ source: s }) => (s.detail_id ?? s.credit_key ?? s.source_key) === hold.allocationKey,
      )?.source ?? fail(503);
    const payment = state.payments.find((p) => p.rootID === source.root_id) ?? fail(503);
    if ((payment.payee.kind === "company" ? 0 : payment.payee.id) !== provider) return [];
    const detail = payment.details.get(hold.allocationKey);
    const kind = source.surplus
      ? "overpayment"
      : (state.installments.find((i) => i.installmentID === detail?.installmentID)?.purpose ??
        fail(503));
    return [{ paymentID: payment.id, kind, amountMinor: String(hold.amountMinor) }];
  }
  if (provider !== 0) return [];
  return (approval.facts.allocations ?? fail(503)).flatMap(({ part, payable, source }) => {
    if (returned && (source?.detail_id ?? source?.credit_key) !== returned.allocationKey) return [];
    const paymentID = source
      ? (state.payments.find((p) => p.rootID === source.root_id)?.id ?? fail(503))
      : undefined;
    return [
      {
        payableID: part.payable_id,
        paymentID,
        kind: payable.kind === "service" ? "supplier" : payable.kind,
        amountMinor: String(returned?.amountMinor ?? part.amount_minor),
      },
    ];
  });
}

// Attempts without a confirmed channel occurrence are obligations of the payee,
// not transactions of any particular bank account or day.
export function openAttempts(
  rows: SignedOutflow[],
  state: Ledger,
  provider: number,
  currency?: string,
) {
  const attempts = new Map<string, SignedOutflow>();
  for (const row of rows) {
    const c = row.cmd;
    if (!("attemptKey" in c)) continue;
    if (c.action === "start-outflow" || c.action === "mark-outflow-unknown")
      attempts.set(c.attemptKey, row);
    else attempts.delete(c.attemptKey);
  }
  return [...attempts.values()].flatMap(({ event, cmd: c }) => {
    if (c.action !== "start-outflow" && c.action !== "mark-outflow-unknown") return [];
    if (currency && c.hold.currency !== currency) return [];
    const parts = portions(rows, state, c.hold, provider);
    if (!parts.length) return [];
    return [
      {
        eventID: event,
        kind: c.hold.kind,
        status: c.action === "start-outflow" ? "processing" : "unknown",
        currency: c.hold.currency,
        amountMinor: String(c.hold.amountMinor),
        portions: parts,
      },
    ];
  });
}

function movement(row: SignedOutflow, rows: SignedOutflow[]) {
  const c = row.cmd;
  if (c.action === "verify-outflow" || c.action === "record-outflow")
    return { ...c, direction: "outbound" as const, kind: c.hold.kind, returned: undefined };
  if (
    c.action === "verify-remittance-return" ||
    c.action === "record-remittance-return" ||
    (c.action === "review-outflow-reversal" && c.decision === "approve")
  ) {
    const original = rows.find((r) => r.event === c.originalEventID)?.cmd;
    if (original?.action !== "verify-outflow") return fail(503);
    const base = { hold: original.hold, direction: "inbound" as const };
    if (c.action !== "review-outflow-reversal")
      return { ...base, ...c, kind: "remittance-return", returned: c };
    const t = row.facts.transaction ?? fail(503);
    const proof = row.facts.evidence?.settlement;
    return {
      ...base,
      ...c,
      kind: "refund-reversal",
      returned: undefined,
      channel: t.channel,
      merchantAccountID: t.merchant_account_id,
      reference: proof?.reference ?? fail(503),
      occurredAt: proof?.occurredAt ?? fail(503),
    };
  }
}

export async function outflowDay(
  ctx: DeliveryContext,
  scope: Day & { caseID: number; state: Ledger },
  cutoff: number,
) {
  const { caseID, state, currency, channel, merchantAccountID, businessDate, payee } = scope;
  const provider = payee.kind === "company" ? 0 : payee.id;
  const rows = await signedOutflows(ctx, caseID);
  const booked = new Map(
    (
      await ctx.query(sql`SELECT o.event_id,e.occurred_at FROM finance_outflows o
 JOIN finance_events e ON e.id=o.event_id WHERE o.case_id=${caseID}`)
    ).rows.map((r) => [Number(r.event_id), new Date(String(r.occurred_at)).toISOString()]),
  );
  const verified = new Set(
    rows.flatMap(({ cmd: c }) => ("recordDigest" in c ? [c.recordDigest] : [])),
  );
  const pending = openAttempts(rows, state, provider, currency);
  for (const item of pending) cutoff = Math.max(cutoff, item.eventID);
  const payables = rows.flatMap(({ facts: f, cmd: c }) => {
    const id = (f.payable ?? f.remittance ?? f.commission)?.payable_id;
    if (provider || !id || c.action !== "propose-payable" || c.currency !== currency) return [];
    if (state.status !== "known") return fail(503);
    const { state: s, source, net, changedAt, reservedAt } = project(rows, id, state.source.now);
    // The settlement and adjustment can be newer than the payable itself,
    // even when their bank movement belongs to another day.
    cutoff = Math.max(cutoff, source.latest.event, changedAt, reservedAt);
    return [
      {
        payableID: id,
        kind: c.basis.kind === "service" ? "supplier" : c.basis.kind,
        dueAt: c.dueAt,
        status: s.status,
        amountMinor: String(c.amountMinor),
        netMinor: String(net),
        settledMinor: String(s.settled),
        heldMinor: String(s.held),
        disputedMinor: String(s.disputed),
        recoveryMinor: String(s.recovery),
        refundPending: s.refundPending,
      },
    ];
  });
  const movements: { key: string; match: Match }[] = [];
  let paid = 0n;
  let returned = 0n;
  for (const row of rows) {
    const { event, cmd } = row;
    if (
      (cmd.action === "record-outflow" || cmd.action === "record-remittance-return") &&
      verified.has(String(row.input))
    )
      continue;
    const m = movement(row, rows);
    if (
      !m ||
      m.currency !== currency ||
      m.channel !== channel ||
      m.merchantAccountID !== merchantAccountID ||
      quoteLocalTime(m.occurredAt).slice(0, 10) !== businessDate
    )
      continue;
    const parts = portions(rows, state, m.hold, provider, m.returned);
    if (!parts.length) continue;
    if (parts.reduce((n, p) => n + BigInt(p.amountMinor), 0n) !== BigInt(m.amountMinor))
      return fail(503);
    cutoff = Math.max(cutoff, event);
    const bookedUTC = booked.get(event) ?? fail(503);
    const confirmed = !!row.facts.transaction;
    if (confirmed) {
      if (m.direction === "outbound") paid += BigInt(m.amountMinor);
      else returned += BigInt(m.amountMinor);
    }
    movements.push({
      key: m.direction + ":" + normalizeReference(channel, m.reference),
      match: {
        sourceKey: "outflow:" + event,
        eventID: event,
        kind: m.kind,
        direction: m.direction,
        portions: parts,
        paymentID: parts.length === 1 ? (parts[0].paymentID ?? null) : null,
        businessDate,
        occurredUTC: catalogInstant(m.occurredAt),
        originalOffset: m.occurredAt.match(/(Z|[+-]\d\d:?\d\d)$/)?.[0] ?? fail(503),
        bookedUTC,
        bookingDay: quoteLocalTime(bookedUTC).slice(0, 10),
        amountMinor: String(m.amountMinor),
        statementMinor: null,
        unallocatedMinor: null,
        issues: confirmed ? [] : ["unverified"],
        hold: !confirmed,
      },
    });
  }
  return {
    cutoff,
    movements,
    summary: { pending, payables, paidMinor: String(paid), returnedMinor: String(returned) },
  };
}

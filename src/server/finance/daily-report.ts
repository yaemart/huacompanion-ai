import { outflowDay, type Portion } from "./outflow-day";
import { createHash } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import { catalogInstant, quoteLocalTime } from "../../lib/quote-time";
import { normalizeReference } from "../../lib/finance/reference";
import { parseDay } from "../../lib/finance/protocol";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { checkPayment, parsePayment } from "./payment-receipts";
import { fail } from "./receipts";
import type { readBalances } from "./balances";

export type Day = ReturnType<typeof parseDay>;
type Ledger = Awaited<ReturnType<typeof readBalances>>;
export function hash(value: unknown) {
  return createHash("sha256")
    .update("finance-day-v1\0")
    .update(JSON.stringify(value))
    .digest("hex");
}
export function scopeKey(caseID: number, d: Day) {
  return hash([
    caseID,
    d.payee.kind === "company" ? 0 : d.payee.id,
    d.channel,
    d.merchantAccountID,
    d.currency,
    d.businessDate,
  ]);
}
function pendingKey(channel: string, reference: string) {
  try {
    return normalizeReference(channel, reference);
  } catch {
    return null;
  }
}
function entry(raw: Record<string, unknown>, d: Day, index: number) {
  const { reference, amountMinor, occurredAt, status, direction = "inbound" } = raw;
  if (direction !== "inbound" && direction !== "outbound") return fail(503);
  if (
    typeof reference !== "string" ||
    typeof occurredAt !== "string" ||
    typeof amountMinor !== "number" ||
    !Number.isSafeInteger(amountMinor) ||
    amountMinor < 1 ||
    amountMinor > 1000000000 ||
    (status !== "settled" && status !== "unknown") ||
    quoteLocalTime(occurredAt).slice(0, 10) !== d.businessDate
  )
    return fail(503);
  return {
    direction: direction as "inbound" | "outbound",
    key: direction + ":" + normalizeReference(d.channel, reference),
    amountMinor,
    utc: catalogInstant(occurredAt),
    offset: occurredAt.trim().match(/(Z|[+-]\d\d:?\d\d)$/i)?.[0] ?? fail(503),
    status,
    index,
  };
}
type Entry = ReturnType<typeof entry>;
export type Match = {
  sourceKey: string;
  direction: "inbound" | "outbound";
  eventID?: number;
  kind?: string;
  portions?: Portion[];
  paymentID: number | null;
  businessDate: string;
  occurredUTC: string;
  originalOffset: string;
  bookedUTC: string | null;
  bookingDay: string | null;
  amountMinor: string;
  statementMinor: string | null;
  unallocatedMinor: string | null;
  issues: string[];
  hold: boolean;
};

export async function dailyReport(ctx: DeliveryContext, caseID: number, d: Day, state: Ledger) {
  if (d.channel !== "fixture-bank") return fail(409);
  const provider = d.payee.kind === "company" ? 0 : d.payee.id;
  const scope = scopeKey(caseID, d);
  const statement = (
    await ctx.query(sql`SELECT id,entries FROM finance_statements
 WHERE case_id=${caseID} AND provider=${provider} AND channel=${d.channel}
 AND account=${d.merchantAccountID} AND currency=${d.currency} AND business_day=${d.businessDate}::date
 ORDER BY id DESC LIMIT 1`)
  ).rows[0];
  if (!statement) return fail(404);
  const previous = (
    await ctx.query(sql`SELECT event_id,version,reviewer,due_at FROM finance_reconciliations
 WHERE scope=${scope} ORDER BY version DESC LIMIT 1`)
  ).rows[0];
  if (!Array.isArray(statement.entries)) return fail(503);
  const bank: Entry[] = statement.entries.map((r: Record<string, unknown>, i: number) =>
    entry(r, d, i),
  );
  const groups = new Map<string, Entry[]>();
  for (const line of bank) {
    const list = groups.get(line.key) ?? [];
    list.push(line);
    groups.set(line.key, list);
  }
  const { rows } =
    await ctx.query(sql`SELECT p.id,p.command,p.event_id,v.verified,v.event_id AS reviewed,e.occurred_at
 FROM finance_payments p LEFT JOIN finance_payment_reviews v ON v.payment_id=p.id
 LEFT JOIN finance_current_owners o ON o.payment_id=p.id
 JOIN finance_events e ON e.id=coalesce(v.event_id,p.event_id)
 WHERE coalesce(o.case_id,p.case_id)=${caseID} AND v.verified IS NOT FALSE
 AND p.command->>'action'='register-payment' AND p.command->>'channel'=${d.channel}
 AND (p.command->>'merchantAccountID')::integer=${d.merchantAccountID}
 AND p.command->>'currency'=${d.currency} AND coalesce((p.command->'payee'->>'id')::integer,0)=${provider}
 AND ((p.command->>'occurredAt')::timestamptz AT TIME ZONE 'Asia/Shanghai')::date=${d.businessDate}::date
 ORDER BY p.id`);
  const matches: Match[] = [];
  const consumed = new Set<number>();
  const keys = rows.map((r) => {
    const cmd = parsePayment(r.command, false);
    if (cmd.action !== "register-payment") return fail(503);
    const key = pendingKey(d.channel, cmd.reference);
    return key ? "inbound:" + key : null;
  });
  const duplicates = new Set<string>();
  const seen = new Set<string>();
  const outgoing = await outflowDay(ctx, { ...d, caseID, state }, 0);
  for (const key of [...keys, ...outgoing.movements.map((m) => m.key)])
    if (key) {
      if (seen.has(key)) duplicates.add(key);
      seen.add(key);
    }
  const approval =
    state.status === "known"
      ? (
          await ctx.query(
            sql`SELECT event_id FROM finance_term_approvals WHERE terms_id=${state.source.termsID}`,
          )
        ).rows[0]
      : undefined;
  let cutoff = Number(approval?.event_id ?? 0);
  // A gap also changes when another account/day funds this payee or an amendment is signed.
  if (state.status === "known") {
    const versions = await ctx.query(
      sql`SELECT max(approval_event) AS event FROM finance_amendments WHERE case_id=${caseID} AND terms_id=${state.source.termsID}`,
    );
    cutoff = Math.max(cutoff, Number(versions.rows[0].event ?? 0));
    for (const payment of state.payments) {
      if (
        payment.currency !== d.currency ||
        (payment.payee.kind === "company" ? 0 : payment.payee.id) !== provider
      )
        continue;
      for (const event of payment.events) cutoff = Math.max(cutoff, event);
    }
  }
  for (const [index, r] of rows.entries()) {
    const cmd = parsePayment(r.command, false);
    if (cmd.action !== "register-payment") return fail(503);
    await checkPayment(ctx, cmd, Number(r.id), Number(r.event_id));
    const p = state.payments.find((p) => p.id === r.id);
    if (r.verified && !p) return fail(503);
    cutoff = Math.max(cutoff, Number(r.event_id), Number(r.reviewed ?? 0), ...(p?.events ?? []));
    const key = keys[index];
    if (!key && r.verified) return fail(503);
    const sources = key ? (groups.get(key) ?? []) : [];
    const line = sources.find((s) => !consumed.has(s.index));
    if (line) consumed.add(line.index);
    const amount = p?.principal ?? BigInt(cmd.amountMinor);
    const issues: string[] = [];
    if (!key) issues.push("invalid-reference");
    if (!p) issues.push("unverified");
    if (!line) issues.push("missing-evidence");
    if (sources.length > 1 || (key && duplicates.has(key))) issues.push("duplicate");
    if (line?.status === "unknown") issues.push("unknown");
    if (line && (BigInt(line.amountMinor) !== amount || line.utc !== cmd.occurredAt))
      issues.push("mismatch");
    const hold = issues.length > 0;
    if (
      p &&
      [...Array.from(p.details.values(), (d) => d.outflow), ...p.surplus.values()].some(
        (o) => o.H || o.J,
      )
    )
      issues.push("outflow-pending");
    if (p?.pending) issues.push("correction-pending");
    if (p?.unallocated) issues.push("unallocated");
    const bookedUTC = new Date(String(r.occurred_at)).toISOString();
    matches.push({
      direction: "inbound",
      sourceKey: "payment:" + r.id,
      paymentID: Number(r.id),
      businessDate: d.businessDate,
      occurredUTC: cmd.occurredAt,
      originalOffset: line?.offset ?? "Z",
      bookedUTC,
      bookingDay: quoteLocalTime(bookedUTC).slice(0, 10),
      amountMinor: String(amount),
      statementMinor: line ? String(line.amountMinor) : null,
      unallocatedMinor: p ? String(p.unallocated) : null,
      issues,
      hold,
    });
  }
  for (const { key, match } of outgoing.movements) {
    const sources = groups.get(key) ?? [];
    const line = sources.find((s) => !consumed.has(s.index));
    if (line) {
      consumed.add(line.index);
      match.statementMinor = String(line.amountMinor);
      match.originalOffset = line.offset;
      if (line.status === "unknown") match.issues.push("unknown");
      if (match.statementMinor !== match.amountMinor || line.utc !== match.occurredUTC)
        match.issues.push("mismatch");
    } else match.issues.push("missing-evidence");
    if (sources.length > 1 || duplicates.has(key)) match.issues.push("duplicate");
    match.hold = match.issues.length > 0;
    matches.push(match);
  }
  for (const line of bank)
    if (!consumed.has(line.index)) {
      const issues = ["unmatched"];
      if (line.status === "unknown") issues.push("unknown");
      if (groups.get(line.key)!.length > 1) issues.push("duplicate");
      matches.push({
        direction: line.direction,
        sourceKey: "statement:" + statement.id + ":" + line.index,
        paymentID: null,
        businessDate: d.businessDate,
        occurredUTC: line.utc,
        originalOffset: line.offset,
        bookedUTC: null,
        bookingDay: null,
        amountMinor: "0",
        statementMinor: String(line.amountMinor),
        unallocatedMinor: null,
        issues,
        hold: false,
      });
    }
  const last = previous
    ? {
        eventID: Number(previous.event_id),
        revision: Number(previous.version),
        reviewerID: Number(previous.reviewer),
        dueAt: new Date(String(previous.due_at)).toISOString(),
      }
    : null;
  const cutoffEventID = Math.max(cutoff, outgoing.cutoff, last?.eventID ?? 0);
  // The signed installments have a payee and a currency, but no merchant account.
  // Keep outstanding obligations separate from the selected day's bank totals.
  const due = state.installments
    .filter(
      (i) =>
        i.gap > 0n &&
        i.currency === d.currency &&
        (i.payee.kind === "company" ? 0 : i.payee.id) === provider,
    )
    .map((i) => ({
      installmentID: i.installmentID,
      node: i.node,
      deadline: i.deadline,
      dueAtSchedule: i.dueAtSchedule,
      gapMinor: String(i.gap),
    }));
  const range = {
    provider,
    channel: d.channel,
    merchantAccountID: d.merchantAccountID,
    currency: d.currency,
    businessDate: d.businessDate,
    timeZone: "Asia/Shanghai",
  };
  const outflow = outgoing.summary;
  const sourceDigest = hash([
    scope,
    statement.id,
    bank,
    cutoffEventID,
    matches,
    last,
    due,
    range,
    outflow,
  ]);
  return {
    range,
    outflow,
    sourceDigest,
    cutoffEventID,
    due,
    statementID: Number(statement.id),
    previous: last,
    rows: matches,
  };
}

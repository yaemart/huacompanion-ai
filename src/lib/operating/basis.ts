import { quoteCurrencies } from "../business.ts";
import { balance } from "../finance/money.ts";
import { catalogInstant } from "../quote-time.ts";
import { choice, integer, literal, record, shape, uuid } from "../quote-v3-fields.ts";
import type { Anchor, Currency, Money, Rate, Result, Source } from "./types.ts";

const currency = choice(quoteCurrencies);
const id = integer(2147483647);
const version = integer();

function code(value: unknown) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value)) {
    throw new Error("Invalid operating code");
  }
  return value;
}

export const parseSource: (raw: unknown) => Source = shape({
  sourceType: code,
  event: integer(),
  purpose: code,
  version,
});

function month(value: unknown) {
  if (typeof value !== "string" || !/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    throw new Error("Invalid operating month");
  }
  return value;
}

export function parseAnchor(raw: unknown): Anchor {
  const { kind } = record(raw);
  switch (kind) {
    case "inquiry":
      return shape({ kind: literal(kind), inquiryID: id })(raw);
    case "case":
      return shape({ kind: literal(kind), caseID: id })(raw);
    case "segment":
      return shape({ kind: literal(kind), caseID: id, itemKey: uuid, segmentKey: uuid })(raw);
    case "channel-period":
      return shape({ kind: literal(kind), channel: code, month })(raw);
    default:
      throw new Error("Invalid operating anchor");
  }
}

function entryMinor(value: unknown) {
  if (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value)) {
    throw new Error("Invalid operating entry");
  }
  return balance(BigInt(value));
}

export const readEntry: (raw: unknown) => Money = shape({ currency, amountMinor: entryMinor });

function nonnegative(value: bigint) {
  if (typeof value !== "bigint" || value < 0n) throw new Error("Expected a nonnegative bigint");
  return value;
}

export function wireMoney(value: Money) {
  return {
    currency: currency(value.currency),
    amountMinor: nonnegative(value.amountMinor).toString(),
  };
}

// Includes subtotals, so the per-entry ceiling belongs at ingestion only.
// The caller has already selected a single entity and checked completeness.
export function sumMoney(unit: Currency, rows: readonly Money[]): Money {
  if (!rows.length) throw new Error("Missing operating amounts");
  const expected = currency(unit);
  let amountMinor = 0n;
  for (const row of rows) {
    if (row.currency !== expected) throw new Error("Cannot combine currencies");
    amountMinor += nonnegative(row.amountMinor);
  }
  return { currency: expected, amountMinor };
}

function effectiveWindow(rate: Rate) {
  version(rate.version);
  currency(rate.currency);
  if (nonnegative(rate.numerator) === 0n || nonnegative(rate.denominator) === 0n) {
    throw new Error("Expected a positive rate");
  }
  if (rate.rounding !== "half-up" && rate.rounding !== "half-even") {
    throw new Error("Invalid rounding policy");
  }
  const from = catalogInstant(rate.validFrom);
  const until = rate.validUntil === null ? null : catalogInstant(rate.validUntil);
  if (until !== null && from >= until) throw new Error("Empty rate interval");
  return { from, until };
}

// One approved schedule for the same entity, role and currency. An overlap
// is ambiguous even if the caller reverses the order of candidate versions.
export function rateAt(rates: readonly Rate[], occurredAt: string): Rate | null {
  const at = catalogInstant(occurredAt);
  let selected: Rate | null = null;
  for (const rate of rates) {
    const { from, until } = effectiveWindow(rate);
    if (at < from || (until !== null && at >= until)) continue;
    if (selected !== null) return null;
    selected = rate;
  }
  return selected;
}

// Input is the total actual time for one approved rounding group and version.
export function costOf(minutes: bigint, rate: Rate | null): Result<Money> {
  nonnegative(minutes);
  if (rate === null) return { value: null, gaps: ["missing-rate"], covered: 0, total: 1 };
  effectiveWindow(rate);
  const scaled = minutes * rate.numerator;
  const whole = scaled / rate.denominator;
  const twiceRemainder = 2n * (scaled % rate.denominator);
  const roundTieUp = rate.rounding === "half-up" || whole % 2n === 1n;
  const up =
    twiceRemainder > rate.denominator || (twiceRemainder === rate.denominator && roundTieUp);
  const amountMinor = balance(whole + (up ? 1n : 0n));
  return { value: { currency: rate.currency, amountMinor }, gaps: [], covered: 1, total: 1 };
}

export function groupCost(parts: readonly bigint[], rate: Rate | null): Result<Money> {
  if (!parts.length) throw new Error("Missing time entries");
  let minutes = 0n;
  for (const part of parts) minutes += nonnegative(part);
  return costOf(minutes, rate);
}

export function minuteVariance(actual: bigint, budget: bigint) {
  const minutes = nonnegative(actual) - nonnegative(budget);
  const ratio = budget === 0n ? null : { numerator: minutes, denominator: budget };
  return { minutes, ratio };
}

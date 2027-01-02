import { quoteCurrencies } from "../business.ts";
import { balance } from "../finance/money.ts";
import { catalogInstant } from "../quote-time.ts";
import { choice, integer, invalid, nullable, shape, uuid } from "../quote-v3-fields.ts";

function minor(v: unknown) {
  if (typeof v !== "string" || !/^(0|[1-9][0-9]{0,9})$/.test(v)) return invalid();
  balance(BigInt(v));
  return v;
}
const part = shape({ lineRef: uuid, amountMinor: minor });
export function code(value: unknown) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(value))
    return invalid();
  return value;
}
const read = shape({
  lineRef: uuid,
  occurredAt: (v: unknown) => {
    if (typeof v !== "string" || v !== v.trim()) return invalid();
    catalogInstant(v);
    return v;
  },
  bearer: choice(["company", "customer", "provider"] as const),
  currency: choice(quoteCurrencies),
  category: choice([
    "supplier",
    "commission",
    "transport",
    "third-party",
    "channel",
    "fixed",
    "model",
    "handoff",
  ] as const),
  amountMinor: nullable(minor),
  includes: (v: unknown) => {
    if (!Array.isArray(v) || v.length > 100) return invalid();
    return Array.from(v, part);
  },
  model: nullable(
    shape({
      billingRef: uuid,
      version: code,
      units: integer(),
      status: choice(["billed", "free", "missing"] as const),
    }),
  ),
  timeID: nullable(integer(2147483647)),
});
export type Fact = ReturnType<typeof read>;

export function parseFact(value: unknown): Fact {
  const f = read(value);
  const { model, category, amountMinor, includes, lineRef, timeID } = f;
  if ((category === "model") !== (model !== null) || (category === "handoff") !== (timeID !== null))
    return invalid();
  if (model?.status === "missing" || timeID !== null) {
    if (amountMinor !== null) return invalid();
  } else if (model?.status === "free") {
    if (amountMinor !== "0") return invalid();
  } else if (amountMinor === null || amountMinor === "0") return invalid();
  if (includes.length && category !== "supplier" && category !== "channel") return invalid();
  const seen = new Set([lineRef]);
  let sum = 0n;
  for (const item of includes) {
    if (seen.has(item.lineRef) || item.amountMinor === "0") return invalid();
    sum += BigInt(item.amountMinor);
    seen.add(item.lineRef);
  }
  if (sum > BigInt(amountMinor ?? "0")) return invalid();
  return f;
}

// Coverage is applied to the underlying invoice line, regardless of posting
// order. Each child is priced in its parent's currency and charged at most once.
export function coverage(facts: readonly Fact[]) {
  const used = new Map<string, bigint>();
  for (const parent of facts) {
    for (const child of parent.includes) {
      used.set(child.lineRef, (used.get(child.lineRef) ?? 0n) + BigInt(child.amountMinor));
    }
  }
  return used;
}

type Totals = Record<string, string>;
function add(out: Totals, unit: string, amount: bigint) {
  if (amount > 0n) out[unit] = (BigInt(out[unit] ?? "0") + amount).toString();
}
export function summarizeCosts(facts: readonly Fact[]) {
  const used = coverage(facts);
  const direct: Totals = {};
  const acquisition: Totals = {};
  const period: Totals = {};
  const included: Totals = {};
  let free = 0;
  let missing = 0;
  let pending = 0;
  let handoffs = 0;
  for (const f of facts) {
    if (f.bearer !== "company") continue;
    if (f.category === "handoff") {
      handoffs++;
      continue;
    }
    if (f.model?.status === "free") {
      free++;
      continue;
    }
    if (f.amountMinor === null) {
      missing++;
      pending++;
      continue;
    }
    const covered = used.get(f.lineRef) ?? 0n;
    const amount = BigInt(f.amountMinor) - covered;
    if (amount < 0n) throw Error("Excess invoice coverage");
    add(included, f.currency, covered);
    if (amount === 0n) continue;
    // Supply and commission require the finance match in P3c-08.
    if (f.category === "supplier" || f.category === "commission") {
      pending++;
      continue;
    }
    const bucket =
      f.category === "fixed" ? period : f.category === "channel" ? acquisition : direct;
    add(bucket, f.currency, amount);
  }
  return { direct, acquisition, period, included, free, missing, pending, handoffs };
}

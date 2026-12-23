import { quoteCurrencies } from "../business.ts";
import { choice, integer, literal, shape, uuid } from "../quote-v3-fields.ts";
import { coverage, type Part as Allocation } from "./coverage.ts";
import { balance } from "./money.ts";
import type { Terms } from "./terms.ts";

type Bucket = Pick<Terms["lines"][number], "currency" | "payee">;
type Fee = Bucket & { sourceID: string; amount: bigint };
export type Part = Bucket & Allocation & { sourceDetailID: string };

// Totals for the entire entitlement, including payments outside this request.
// Only contractually permitted, evidenced deductions belong in this snapshot.
export type Right = Bucket & {
  principal: bigint;
  retained: bigint;
  nonRefundableFees: readonly Fee[];
  refunded: bigint;
  held: bigint;
};

// One approved, due obligation. The caller supplies cumulative amounts in its currency.
export type Due = {
  currency: Bucket["currency"];
  approved: bigint;
  increases: bigint;
  reductions: bigint;
  settled: bigint;
  held: bigint;
  disputed: bigint;
  heldInDispute: bigint;
};

const currency = choice(quoteCurrencies);
const company = shape({ kind: literal("company") });
const provider = shape({ kind: literal("provider"), id: integer(2147483647) });

function payeeID({ payee }: Bucket) {
  if (payee.kind === "provider") return provider(payee).id;
  company(payee);
  return null;
}

// Unlike a single entry, a cumulative total can exceed the transaction limit.
function total(amount: bigint) {
  if (typeof amount !== "bigint" || amount < 0n) throw new Error("Invalid finance total");
  return amount;
}

function deductions(right: Right, checkBucket: (entry: Bucket) => void) {
  const seen = new Map<string, bigint>();
  let amount = balance(right.retained);
  if (!Array.isArray(right.nonRefundableFees)) throw new Error("Invalid finance fees");
  for (const fee of right.nonRefundableFees) {
    checkBucket(fee);
    const key = uuid(fee.sourceID);
    const value = balance(fee.amount);
    const previous = seen.get(key);
    if (value === 0n || (previous !== undefined && value !== previous))
      throw new Error("Invalid finance fee evidence");
    if (previous === undefined) {
      seen.set(key, value);
      amount += value;
    }
  }
  return amount;
}

// A request-level ceiling, never authorization to debit a particular source.
// Check the proposed split against each source again when reserving funds.
export function refundLimit(right: Right, parts: readonly Part[]): bigint {
  const code = currency(right.currency);
  const payee = payeeID(right);
  function checkBucket(entry: Bucket) {
    if (entry.currency !== code || payeeID(entry) !== payee)
      throw new Error("Mismatched refund source");
  }

  const net = total(right.principal) - total(right.refunded) - total(right.held);
  const remaining = net - deductions(right, checkBucket);
  if (remaining < 0n) throw new Error("Inconsistent refund entitlement");

  const sources = new Set<string>();
  // Validate every allocation before adding it to the selected entitlement slices.
  const { transferable } = coverage(0n, parts);
  let selectedRefunds = 0n;
  let selectedHolds = 0n;
  let selectedNet = 0n;
  for (const part of parts) {
    checkBucket(part);
    const key = uuid(part.sourceDetailID);
    if (sources.has(key)) throw new Error("Duplicate refund source");
    sources.add(key);
    selectedRefunds += part.R;
    selectedHolds += part.H;
    selectedNet += part.A - part.R - part.H;
  }
  // A partial selection must leave a valid remainder on the unselected payments.
  if (selectedRefunds > right.refunded || selectedHolds > right.held || selectedNet > net)
    throw new Error("Inconsistent refund sources");
  return remaining < transferable ? remaining : transferable;
}

export function payableBalance(input: Due): { available: bigint; recovery: bigint } {
  currency(input.currency);
  const net = balance(input.approved) + total(input.increases) - total(input.reductions);
  const overlap = total(input.heldInDispute);
  const held = total(input.held);
  const disputed = total(input.disputed);
  if (overlap > held || overlap > disputed) throw new Error("Invalid settlement overlap");
  const blocked = held + disputed - overlap;
  const remaining = net - total(input.settled) - blocked;
  return remaining < 0n
    ? { available: 0n, recovery: -remaining }
    : { available: remaining, recovery: 0n };
}

import { quoteCurrencies } from "../business.ts";
import { catalogInstant } from "../quote-time.ts";
import { choice, digest, integer, literal, record, shape, text, uuid } from "../quote-v3-fields.ts";
import { money, priceMinor } from "./money.ts";

function invalid(): never {
  throw new Error("Invalid finance terms");
}

function list<T>(read: (raw: unknown) => T) {
  return (value: unknown): T[] => {
    if (!Array.isArray(value) || Reflect.ownKeys(value).length !== value.length + 1)
      return invalid();
    const items: T[] = [];
    for (let i = 0; i < value.length; i++) {
      const entry = Object.getOwnPropertyDescriptor(value, String(i));
      if (!entry?.enumerable || !("value" in entry)) return invalid();
      items.push(read(entry.value));
    }
    return items;
  };
}

const id = integer(2147483647);
const currency = choice(quoteCurrencies);
const provider = shape({ kind: literal("provider"), id });
const company = shape({ kind: literal("company") });
const fixed = shape({ at: catalogInstant });
const relative = shape({
  event: choice(["terms-signed", "completion-signed"] as const),
  afterSeconds: integer(Math.floor(Number.MAX_SAFE_INTEGER / 1000), 0),
});

const installment = shape({
  installmentID: uuid,
  currency,
  amountMinor: (value) => Number(money(value)),
  node: choice(["schedule", "start", "completion"] as const),
  deadline: (value) => (Object.hasOwn(record(value), "at") ? fixed(value) : relative(value)),
});
const paymentFields = {
  currency,
  amountMinor: priceMinor,
  direction: choice(["pay-hua", "hua-collects-for-third-party", "pay-third-party"] as const),
  purpose: choice(["service", "deposit", "collection", "direct"] as const),
  payee: (value: unknown) => (record(value).kind === "company" ? company(value) : provider(value)),
  beneficiary: (value: unknown) => (value === null ? null : provider(value)),
  refundTermsVersion: integer(),
  publicNote: text(),
  prepayment: choice(["required", "waived", "zero-price"] as const),
  installments: list(installment),
};
const line = shape({ sourceVersion: integer(), lineId: uuid, ...paymentFields });
export const parseDraftPlan = shape({
  previousVersion: integer(Number.MAX_SAFE_INTEGER, 0),
  lines: list(shape({ clientLineKey: uuid, ...paymentFields })),
});
export type DraftPlan = ReturnType<typeof parseDraftPlan>;
const terms = shape({
  protocol: literal("finance-terms-v1"),
  caseID: id,
  quoteID: id,
  quoteRevision: integer(),
  contractFingerprint: digest,
  effectiveFingerprint: digest,
  currency,
  totalMinor: priceMinor,
  lines: list(line),
});

export type Terms = ReturnType<typeof terms>;
type Line = Terms["lines"][number];

type PaymentLine = DraftPlan["lines"][number] | Line;
function validatePayment(row: PaymentLine) {
  const direct = row.direction === "pay-third-party";
  const collection = row.direction === "hua-collects-for-third-party";
  if (
    direct !== (row.payee.kind === "provider") ||
    direct !== (row.purpose === "direct") ||
    collection !== (row.beneficiary !== null) ||
    collection !== (row.purpose === "collection")
  ) {
    invalid();
  }
}

function validateInstallments(row: PaymentLine, ids: Set<string>) {
  let total = 0n;
  let prepaid = false;
  for (const part of row.installments) {
    if (ids.has(part.installmentID) || part.currency !== row.currency) invalid();
    ids.add(part.installmentID);
    const after = part.node === "completion";
    const anchored = "event" in part.deadline && part.deadline.event === "completion-signed";
    if (after !== anchored) invalid();
    if (!after) prepaid = true;
    total += BigInt(part.amountMinor);
  }
  const expected = total === 0n ? "zero-price" : prepaid ? "required" : "waived";
  if (total !== BigInt(row.amountMinor) || row.prepayment !== expected) invalid();
}

export function validateDraftPayments(draft: DraftPlan) {
  const ids = new Set<string>();
  for (const row of draft.lines) {
    validatePayment(row);
    validateInstallments(row, ids);
  }
}

// Validates the plan itself. Matching every frozen line, retained amount and
// actual party against the trusted effective contract belongs to the signer.
export function parseTerms(value: unknown): Terms {
  const plan = terms(value);
  if (!plan.lines.length) invalid();
  const keys = new Set<string>();
  const ids = new Set<string>();
  let total = 0n;
  for (const row of plan.lines) {
    const key = [row.sourceVersion, row.lineId, row.direction].join("/");
    if (keys.has(key) || row.currency !== plan.currency) invalid();
    keys.add(key);
    validatePayment(row);
    validateInstallments(row, ids);
    total += BigInt(row.amountMinor);
  }
  if (total !== BigInt(plan.totalMinor)) invalid();
  return plan;
}

type Timing = {
  node: "schedule" | "start" | "work" | "completion";
  now: string;
  signedAt: string;
  completedAt?: string;
};

const instant = (value: unknown) => Date.parse(catalogInstant(value));

// Use caller-provided signed events and database time. Preserve installment
// identities so that overpayment on one cannot cover another.
export function dueInstallments(row: Line, timing: Timing) {
  const { node } = timing;
  if (!["schedule", "start", "work", "completion"].includes(node)) invalid();
  const now = instant(timing.now);
  const signed = instant(timing.signedAt);
  const completed = timing.completedAt === undefined ? undefined : instant(timing.completedAt);
  if (signed > now || (node === "completion") !== (completed !== undefined)) invalid();
  if (completed !== undefined && (completed < signed || completed > now)) invalid();

  return row.installments.filter(({ node: required, deadline }) => {
    if (required === "schedule" || (required === "start" && node !== "schedule")) return true;
    if ("at" in deadline) return now >= instant(deadline.at);
    const anchor = deadline.event === "completion-signed" ? completed : signed;
    return anchor !== undefined && now - anchor >= deadline.afterSeconds * 1000;
  });
}

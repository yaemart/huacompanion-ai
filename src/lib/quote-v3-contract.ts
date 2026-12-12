import { createHash } from "node:crypto";
import { quoteCurrencies } from "./business.ts";
import { catalogLanguages } from "./catalog-options.ts";
import { catalogInstant } from "./catalog-pricing.ts";
import { serviceProductMap, type ProductKey } from "./catalog-pricing-options.ts";
import type {
  PublicParty,
  QuoteV3FrozenLine,
  QuoteV3Public,
  QuoteV3Stored,
  QuoteV3PublicPayment,
} from "./quote-v3-types.ts";

type Reader<T> = (value: unknown) => T;
type Shape<S extends Record<string, Reader<unknown>>> = { [K in keyof S]: ReturnType<S[K]> };
export function canRetainQuoteV3Confirmation(status: unknown) {
  return status === "accepted" || status === "superseded" || status === "withdrawn";
}

function invalid(): never {
  throw Error("Invalid quote-v3 frozen contract");
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  if (![null, Object.prototype].includes(Object.getPrototypeOf(value))) return invalid();
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (typeof key !== "string" || !descriptor.enumerable || !("value" in descriptor))
      return invalid();
  }
  return value as Record<string, unknown>;
}
function shape<S extends Record<string, Reader<unknown>>>(
  schema: S,
  envelope = false,
): Reader<Shape<S>> {
  return (value) => {
    const row = record(value);
    if (!envelope && Object.keys(row).some((key) => !Object.hasOwn(schema, key))) return invalid();
    return Object.fromEntries(
      Object.entries(schema).map(([key, read]) => {
        if (!Object.hasOwn(row, key)) return invalid();
        return [key, read(row[key])];
      }),
    ) as Shape<S>;
  };
}
const text =
  (max = 4000): Reader<string> =>
  (value) => {
    if (
      typeof value !== "string" ||
      value.length > max ||
      !value.isWellFormed() ||
      value.includes("\u0000") ||
      !/[^\p{C}\p{Z}\p{M}\p{Default_Ignorable_Code_Point}\s\u2800]/u.test(value)
    )
      return invalid();
    return value.trim();
  };
const integer =
  (max = Number.MAX_SAFE_INTEGER, min = 1): Reader<number> =>
  (value) =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max
      ? value
      : invalid();
const choice =
  <T extends string>(values: readonly T[]): Reader<T> =>
  (value) =>
    values.find((candidate) => candidate === value) ?? invalid();
const literal =
  <T extends string | number>(expected: T): Reader<T> =>
  (value) =>
    value === expected ? expected : invalid();
const nullable =
  <T>(read: Reader<T>): Reader<T | null> =>
  (value) =>
    value === null ? null : read(value);
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const digest: Reader<string> = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value) ? value : invalid();
const uuid: Reader<string> = (value) =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    ? value.toLowerCase()
    : invalid();
const unit = choice(["per-action", "per-hour"] as const);
const scope = shape({
  included: text(),
  excluded: text(),
  materialsPolicyRef: text(),
  responseWindow: text(),
  overage: text(),
  deliverables: text(),
});
const partyText = { name: text(200), duty: text(2000) };
const party = <K extends PublicParty["kind"]>(kinds: readonly K[]) =>
  shape({ kind: choice(kinds), ...partyText });
const price = shape({
  version: integer(),
  baseMinor: integer(100000000, 0),
  unitMinor: integer(100000000, 0),
  currency: choice(quoteCurrencies),
  unit,
  priceMode: choice(["fixed", "from"] as const),
  priceConditions: nullable(text()),
  taxNote: text(),
  validFrom: catalogInstant,
  validUntil: catalogInstant,
  scopeRevision: digest,
  scopeSnapshot: scope,
});
const responsibilities = shape({
  execution: party(["staff", "provider"]),
  undertaking: party(["company", "provider", "staff", "manual"]),
  contracting: party(["company", "provider", "staff", "manual"]),
  payee: party(["company", "provider"]),
  aftercare: party(["company", "provider", "staff", "manual"]),
  huaCommitment: shape({ kind: literal("company"), ...partyText, limitations: text(2000) }),
});
const paymentFields = shape({
  kind: choice(["pay-hua", "pay-third-party", "hua-collects-for-third-party"] as const),
  thirdPartyFeeNote: text(2000),
  depositNote: text(2000),
  collection: nullable(shape({ beneficiary: party(["provider"]), customerNote: text(2000) })),
});
function payment(value: unknown): QuoteV3PublicPayment {
  const row = paymentFields(value);
  if (row.kind === "hua-collects-for-third-party")
    return { ...row, kind: row.kind, collection: row.collection ?? invalid() };
  if (row.collection !== null) return invalid();
  return { ...row, kind: row.kind, collection: null };
}
const termsSource: Reader<QuoteV3Stored["termsSource"]> = (value) =>
  record(value).kind === "manual"
    ? shape({ kind: literal("manual"), note: text(1000) })(value)
    : shape({ kind: literal("template"), templateKey: text(200), sourceUpdatedAt: catalogInstant })(
        value,
      );
const lineFields = shape({
  lineId: uuid,
  label: text(200),
  quantity: integer(10000),
  unitMinor: integer(100000000, 0),
  productKey: choice(Object.keys(serviceProductMap) as ProductKey[]),
  actionCode: text(200),
  unit,
  serviceWindow: shape({
    city: literal("shanghai"),
    language: choice(catalogLanguages.map((l) => l.code)),
    startsAt: catalogInstant,
    endsAt: catalogInstant,
  }),
  fulfillment: choice(["direct", "supplier", "professional-coordination"] as const),
  priceSnapshot: price,
  responsibilitySnapshot: responsibilities,
  paymentArrangement: payment,
  adjustment: nullable(
    shape({
      baseMinor: integer(100000000, 0),
      unitMinor: integer(100000000, 0),
      customerNote: text(2000),
    }),
  ),
  conditionsAcknowledgement: nullable(text(2000)),
});
function line(value: unknown): QuoteV3FrozenLine {
  const row = lineFields(value);
  const p = row.priceSnapshot;
  const window = row.serviceWindow;
  if (
    !serviceProductMap[row.productKey].actions.some((action) => action === row.actionCode) ||
    p.unit !== row.unit ||
    p.unitMinor !== row.unitMinor
  )
    return invalid();
  if (!(
    p.validFrom <= window.startsAt &&
    window.startsAt < window.endsAt &&
    window.endsAt < p.validUntil
  ))
    return invalid();
  if (p.scopeRevision !== sha(JSON.stringify(Object.values(p.scopeSnapshot)))) return invalid();
  if (p.priceMode === "from" && (!p.priceConditions || !row.conditionsAcknowledgement))
    return invalid();
  if (
    row.adjustment
      ? row.adjustment.baseMinor !== p.baseMinor || row.adjustment.unitMinor !== row.unitMinor
      : p.baseMinor !== row.unitMinor
  )
    return invalid();
  const execution = row.responsibilitySnapshot.execution.kind;
  if (
    (row.fulfillment === "direct" && execution !== "staff") ||
    (row.fulfillment === "supplier" && execution !== "provider")
  )
    return invalid();
  if (
    (row.paymentArrangement.kind === "pay-third-party") !==
    (row.responsibilitySnapshot.payee.kind === "provider")
  )
    return invalid();
  return row;
}
function lines(value: unknown): QuoteV3FrozenLine[] {
  if (!Array.isArray(value)) return invalid();
  const count = integer(30)(value.length);
  if (Reflect.ownKeys(value).length !== count + 1) return invalid();
  const result: QuoteV3FrozenLine[] = [];
  for (let index = 0; index < count; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor?.enumerable || !("value" in descriptor)) return invalid();
    result.push(line(descriptor.value));
  }
  return result;
}
const quoteFields = shape(
  {
    id: integer(2147483647),
    serviceCase: integer(2147483647),
    revision: integer(),
    lineFormat: literal(3),
    contractSchema: literal(3),
    title: text(200),
    scope: text(),
    included: text(),
    excluded: text(),
    terms: text(),
    currency: choice(quoteCurrencies),
    expiresAt: catalogInstant,
    termsSource,
    termsRevision: digest,
    lines,
    totalMinor: integer(1000000000, 0),
  },
  true,
);
function contract(value: unknown) {
  const row = quoteFields(value);
  if (
    row.termsRevision !== sha(row.terms) ||
    new Set(row.lines.map((l) => l.lineId)).size !== row.lines.length
  )
    return invalid();
  if (row.lines.some((l) => l.priceSnapshot.currency !== row.currency)) return invalid();
  const total = row.lines.reduce((sum, l) => sum + l.quantity * l.unitMinor, 0);
  if (!Number.isSafeInteger(total) || total > 1000000000 || row.totalMinor !== total)
    return invalid();
  return row;
}
const fingerprint = (value: ReturnType<typeof contract>) =>
  sha(JSON.stringify(["quote-contract-v3", value]));
export function quoteContractFingerprintV3(value: unknown): string {
  return fingerprint(contract(value));
}
/** Validate the frozen contract, not authorization or mutable lifecycle metadata. */
export function validateQuoteV3Stored(value: unknown): QuoteV3Stored {
  const row = contract(value);
  const input = value as Record<string, unknown>;
  if (!Object.hasOwn(input, "contractFingerprint")) return invalid();
  const contractFingerprint = digest(input.contractFingerprint);
  if (contractFingerprint !== fingerprint(row)) return invalid();
  return { ...row, contractFingerprint };
}
export function projectQuoteV3Public(value: unknown): QuoteV3Public {
  return validateQuoteV3Stored(value);
}

export {
  line as validateQuoteV3FrozenLine,
  record as quoteV3Record,
  shape as quoteV3Shape,
  text as quoteV3Text,
  integer as quoteV3Integer,
  choice as quoteV3Choice,
  literal as quoteV3Literal,
  digest as quoteV3Digest,
  uuid as quoteV3UUID,
};

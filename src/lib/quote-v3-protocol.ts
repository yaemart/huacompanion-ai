import { parseDraftPlan } from "./finance/terms.ts";
import { createHash } from "node:crypto";
import { quoteCurrencies } from "./business.ts";
import { parseQuoteV3Create } from "./quote-v3-input.ts";
import {
  validateQuoteV3Stored,
  quoteV3Record as record,
  quoteV3Shape as shape,
  quoteV3Text as text,
  quoteV3Integer as integer,
  quoteV3Choice as choice,
  quoteV3Literal as literal,
  quoteV3Digest as digest,
  quoteV3UUID as uuid,
} from "./quote-v3-contract.ts";
import type {
  QuoteV3StaffCommand,
  QuoteV3ConfirmIntent,
  QuoteV3ReviewSets,
} from "./quote-v3-types.ts";

export const quoteV3StaffBodyLimit = 1_000_000;

function invalid(): never {
  throw Error("Invalid quote-v3 protocol");
}
const id = integer(2147483647);
const none = (value: unknown): null => (value === null ? null : invalid());
const instant = (value: unknown): string => {
  if (
    typeof value !== "string" ||
    !/^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString() !== value
  )
    return invalid();
  return value;
};
function list<T>(value: unknown, read: (value: unknown) => T, min = 0): T[] {
  if (!Array.isArray(value)) return invalid();
  const count = integer(30, min)(value.length);
  if (Reflect.ownKeys(value).length !== count + 1) return invalid();
  const result: T[] = [];
  for (let index = 0; index < count; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor?.enumerable || !("value" in descriptor)) return invalid();
    result.push(read(descriptor.value));
  }
  return result;
}
function set(value: unknown, read = uuid, min = 0): string[] {
  const result = list(value, read, min);
  if (new Set(result).size !== result.length) return invalid();
  return result.sort();
}
const readSets = shape({
  responsibility: (v) => set(v),
  priceAdjustment: (v) => set(v),
  collection: (v) => set(v),
  unknownCost: (v) => set(v),
});
export { readSets as parseQuoteV3ReviewSets };
const identity = {
  protocol: literal("quote-v3"),
  expectedActorID: id,
  caseID: id,
  expectedCaseRevision: integer(),
  operationKey: uuid,
};

export function parseQuoteV3StaffCommand(value: unknown, now: string): QuoteV3StaffCommand {
  const action = choice(["quote", "submit-review", "review", "send", "withdraw", "stage"] as const)(
    record(value).action,
  );
  const row = record(value);
  if (action === "quote") {
    if (!Object.hasOwn(row, "paymentPlan")) return parseQuoteV3Create(value, now);
    const { paymentPlan, ...base } = row;
    return { ...parseQuoteV3Create(base, now), paymentPlan: parseDraftPlan(paymentPlan) };
  }
  const target = { quote: id, expectedQuoteUpdatedAt: instant };
  const binding = Object.hasOwn(row, "jointDigest") ? { ...target, jointDigest: digest } : target;
  if (action === "stage")
    return shape({
      ...identity,
      action: literal(action),
      stage: choice(["discovery", "quoting", "paused", "cancelled"] as const),
      reason: text(2000),
    })(value);
  if (action === "review")
    return shape({
      ...identity,
      action: literal(action),
      ...binding,
      decision: choice(["approved", "rejected"] as const),
      reason: text(2000),
      selfReview: (v) => (typeof v === "boolean" ? v : invalid()),
      confirmations: readSets,
    })(value);
  if (action === "withdraw")
    return shape({ ...identity, action: literal(action), ...target, reason: text(2000) })(value);
  return shape({ ...identity, action: literal(action), ...binding })(value);
}
export function parseQuoteV3Confirm(value: unknown): QuoteV3ConfirmIntent {
  const row = record(value);
  const common = {
    action: literal("confirm"),
    quote: id,
    key: uuid,
    expectedCustomerID: id,
    expectedQuoteUpdatedAt: instant,
    expectedQuoteFingerprint: digest,
  };
  if (row.confirmationVersion === 3)
    return shape({
      ...common,
      confirmationVersion: literal(3),
      jointDigest: digest,
      envelopeDigest: digest,
      agree: (v): true => (v === true ? true : invalid()),
    })(value);
  return shape({
    ...common,
    confirmationVersion: literal(2),
    ...(Object.hasOwn(row, "confirmationTrack") ? { confirmationTrack: literal("legacy") } : {}),
  })(value);
}
export function confirmsQuoteV3ReviewSets(
  submitted: unknown,
  required: QuoteV3ReviewSets,
): boolean {
  try {
    return JSON.stringify(readSets(submitted)) === JSON.stringify(readSets(required));
  } catch {
    return false;
  }
}
const roles = [
  "execution",
  "undertaking",
  "contracting",
  "payee",
  "aftercare",
  "huaCommitment",
] as const;
function source(value: unknown) {
  const kind = record(value).kind;
  return kind === "staff" || kind === "provider"
    ? shape({ kind: choice(["staff", "provider"] as const), id, basisRef: text(2000) })(value)
    : shape({ kind: choice(["company", "manual"] as const), basisRef: text(2000) })(value);
}
const sourceFields = Object.fromEntries(roles.map((role) => [role, source])) as Record<
  (typeof roles)[number],
  typeof source
>;
const reference = shape({
  priceID: id,
  priceVersion: integer(),
  priceRevision: integer(),
  priceDefinitionDigest: digest,
  capabilityID: id,
  capabilityDefinitionDigest: digest,
  subjectType: choice(["staff", "provider"] as const),
  subjectID: id,
  responsibilitySources: shape(sourceFields),
  adjustmentReason: (v) => (v === null ? null : text(2000)(v)),
  collectionReason: (v) => (v === null ? null : text(2000)(v)),
  collectionBeneficiary: (v) => (v === null ? null : source(v)),
});
export const validateQuoteV3Reference = reference;
const costBase = {
  currency: choice(quoteCurrencies),
  unit: choice(["per-action", "per-hour"] as const),
  scopeRevision: digest,
};
const missingCode = (value: unknown): string => {
  const code = text(100)(value);
  return /^[a-z][a-zA-Z0-9.:-]*$/.test(code) ? code : invalid();
};
const completeCost = shape({
  ...costBase,
  completeness: literal("complete"),
  costVersion: id,
  definitionDigest: digest,
  scenarioKey: text(300),
  unitCostMinor: integer(1000000000, 0),
  lineCostMinor: integer(1000000000, 0),
  missing: (v): [] => {
    if (list(v, missingCode).length) return invalid();
    return [];
  },
});
const unknownCost = shape({
  ...costBase,
  completeness: literal("unknown"),
  costVersion: none,
  definitionDigest: none,
  scenarioKey: none,
  unitCostMinor: none,
  lineCostMinor: none,
  missing: (v) => set(v, missingCode, 1),
});
const privateLine = shape({
  lineId: uuid,
  reference,
  cost: (value) =>
    record(value).completeness === "complete" ? completeCost(value) : unknownCost(value),
});
const bundleFields = shape({
  quote: validateQuoteV3Stored,
  teamID: id,
  lines: (v) => list(v, privateLine, 1),
});
export function validateQuoteV3PrivateBundle(value: unknown) {
  const bundle = bundleFields(value);
  const byID = new Map(bundle.lines.map((line) => [line.lineId, line]));
  if (byID.size !== bundle.lines.length || bundle.lines.length !== bundle.quote.lines.length)
    return invalid();
  let knownCostMinor = 0;
  const lines = bundle.quote.lines.map((publicLine) => {
    const line = byID.get(publicLine.lineId) ?? invalid();
    const r = line.reference,
      c = line.cost;
    if (
      r.priceVersion !== publicLine.priceSnapshot.version ||
      r.subjectType !== publicLine.responsibilitySnapshot.execution.kind
    )
      return invalid();
    for (const role of roles)
      if (r.responsibilitySources[role].kind !== publicLine.responsibilitySnapshot[role].kind)
        return invalid();
    const execution = r.responsibilitySources.execution;
    if (!("id" in execution) || execution.id !== r.subjectID) return invalid();
    if (
      (publicLine.adjustment === null) !== (r.adjustmentReason === null) ||
      (publicLine.paymentArrangement.kind === "hua-collects-for-third-party") !==
        (r.collectionReason !== null) ||
      (publicLine.paymentArrangement.kind === "hua-collects-for-third-party"
        ? r.collectionBeneficiary?.kind !== "provider"
        : r.collectionBeneficiary !== null)
    )
      return invalid();
    if (
      c.currency !== bundle.quote.currency ||
      c.unit !== publicLine.unit ||
      c.scopeRevision !== publicLine.priceSnapshot.scopeRevision
    )
      return invalid();
    if (
      c.completeness === "complete" &&
      (c.scenarioKey !==
        `${publicLine.fulfillment}:${r.subjectType}:${r.subjectID}:${r.capabilityID}` ||
        c.lineCostMinor !== c.unitCostMinor * publicLine.quantity)
    )
      return invalid();
    if (c.completeness === "complete")
      knownCostMinor = integer(1000000000, 0)(knownCostMinor + c.lineCostMinor);
    return line;
  });
  return { ...bundle, lines };
}
export function requiredQuoteV3ReviewSets(value: unknown): QuoteV3ReviewSets {
  const bundle = validateQuoteV3PrivateBundle(value);
  return readSets({
    responsibility: bundle.quote.lines.map((line) => line.lineId),
    priceAdjustment: bundle.quote.lines
      .filter((line) => line.adjustment !== null)
      .map((line) => line.lineId),
    collection: bundle.quote.lines
      .filter((line) => line.paymentArrangement.kind === "hua-collects-for-third-party")
      .map((line) => line.lineId),
    unknownCost: bundle.lines
      .filter((line) => line.cost.completeness === "unknown")
      .map((line) => line.lineId),
  });
}
export function quoteV3PrivateDigest(value: unknown): string {
  const bundle = validateQuoteV3PrivateBundle(value);
  return createHash("sha256")
    .update(
      JSON.stringify([
        "quote-private-intent-v3",
        bundle.quote.contractFingerprint,
        bundle.teamID,
        bundle.lines,
      ]),
    )
    .digest("hex");
}

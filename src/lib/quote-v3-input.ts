import { quoteCurrencies } from "./business.ts";
import { catalogLanguages } from "./catalog-options.ts";
import { catalogInstant } from "./quote-time.ts";
import { serviceProductMap, type ProductKey } from "./catalog-pricing-options.ts";
import type { PartyIntent, QuoteV3CreateIntent, QuoteV3LineIntent } from "./quote-v3-types.ts";

function invalid(): never {
  throw new Error("Invalid quote-v3 create intent");
}
function object(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  if (![null, Object.prototype].includes(Object.getPrototypeOf(value))) return invalid();
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !fields.includes(key)) return invalid();
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (!descriptor.enumerable || !("value" in descriptor)) return invalid();
  }
  return value as Record<string, unknown>;
}
function text(value: unknown, max = 4000): string {
  if (
    typeof value !== "string" ||
    value.length > max ||
    !value.isWellFormed() ||
    value.includes("\u0000") ||
    !/[^\p{C}\p{Z}\p{M}\p{Default_Ignorable_Code_Point}\s\u2800]/u.test(value)
  )
    return invalid();
  return value.trim();
}
function integer(value: unknown, max: number, min = 1): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max
    ? value
    : invalid();
}
const id = (value: unknown) => integer(value, 2147483647);
function choice<T extends string>(value: unknown, values: readonly T[]): T {
  return values.find((item) => item === value) ?? invalid();
}
function instant(value: unknown): string {
  return catalogInstant(value);
}
function party<K extends PartyIntent["kind"]>(
  value: unknown,
  kinds: readonly K[],
  commitment?: boolean,
): Extract<PartyIntent, { kind: K }>;
function party(
  value: unknown,
  kinds: readonly PartyIntent["kind"][],
  commitment = false,
): PartyIntent {
  const row = object(value, [
    "kind",
    "id",
    "name",
    "basisRef",
    "duty",
    ...(commitment ? ["limitations"] : []),
  ]);
  const kind = choice(row.kind, kinds);
  const basis = { basisRef: text(row.basisRef, 2000), duty: text(row.duty, 2000) };
  if (kind === "company") {
    if ("id" in row || "name" in row) return invalid();
    return { kind, ...basis };
  }
  if (kind === "manual") {
    if ("id" in row) return invalid();
    return { kind, ...basis, name: text(row.name, 200) };
  }
  if ("name" in row) return invalid();
  return { kind, ...basis, id: id(row.id) };
}
function termsSource(value: unknown): QuoteV3CreateIntent["quote"]["termsSource"] {
  const row = object(value, ["kind", "note", "templateKey", "sourceUpdatedAt"]);
  if (row.kind === "manual") {
    if ("templateKey" in row || "sourceUpdatedAt" in row) return invalid();
    return { kind: "manual", note: text(row.note, 1000) };
  }
  if (row.kind !== "template" || "note" in row) return invalid();
  return {
    kind: "template",
    templateKey: text(row.templateKey, 200),
    sourceUpdatedAt: instant(row.sourceUpdatedAt),
  };
}
function readLine(value: unknown, now: string): QuoteV3LineIntent {
  const row = object(value, [
    "clientLineKey",
    "label",
    "quantity",
    "productKey",
    "actionCode",
    "unit",
    "priceID",
    "capabilityID",
    "serviceWindow",
    "fulfillment",
    "responsibility",
    "paymentArrangement",
    "adjustment",
    "conditionsAcknowledgement",
    "costVersionID",
    "selection",
  ]);
  const productKey = choice(row.productKey, Object.keys(serviceProductMap) as ProductKey[]);
  const window = object(row.serviceWindow, ["city", "language", "startsAt", "endsAt"]);
  const startsAt = instant(window.startsAt);
  const endsAt = instant(window.endsAt);
  if (startsAt < now || endsAt <= startsAt) return invalid();
  const fulfillment = choice(row.fulfillment, [
    "direct",
    "supplier",
    "professional-coordination",
  ] as const);
  const roles = object(row.responsibility, [
    "execution",
    "undertaking",
    "contracting",
    "payee",
    "aftercare",
    "huaCommitment",
  ]);
  const execution = party(
    roles.execution,
    fulfillment === "direct"
      ? ["staff"]
      : fulfillment === "supplier"
        ? ["provider"]
        : ["staff", "provider"],
  );
  const payee = party(roles.payee, ["company", "provider"]);
  const commitment = object(roles.huaCommitment, ["kind", "basisRef", "duty", "limitations"]);
  const payment = object(row.paymentArrangement, [
    "kind",
    "thirdPartyFeeNote",
    "depositNote",
    "collection",
  ]);
  const kind = choice(payment.kind, [
    "pay-hua",
    "pay-third-party",
    "hua-collects-for-third-party",
  ] as const);
  if ((kind === "pay-third-party") !== (payee.kind === "provider")) return invalid();
  let collection: QuoteV3LineIntent["paymentArrangement"]["collection"] = null;
  if (kind === "hua-collects-for-third-party") {
    const detail = object(payment.collection, ["beneficiary", "reason", "customerNote"]);
    const beneficiary = party(detail.beneficiary, ["provider"]);
    if (beneficiary.kind !== "provider") return invalid();
    collection = {
      beneficiary,
      reason: text(detail.reason, 2000),
      customerNote: text(detail.customerNote, 2000),
    };
  } else if (payment.collection !== null) return invalid();
  let adjustment: QuoteV3LineIntent["adjustment"] = null;
  if (row.adjustment !== null) {
    const detail = object(row.adjustment, ["unitMinor", "reason", "customerNote"]);
    adjustment = {
      unitMinor: integer(detail.unitMinor, 100000000, 0),
      reason: text(detail.reason, 2000),
      customerNote: text(detail.customerNote, 2000),
    };
  }
  let selection: QuoteV3LineIntent["selection"];
  if (Object.hasOwn(row, "selection")) {
    const binding = object(row.selection, ["catalog", "names"]);
    const names = binding.names;
    const count = collection ? 7 : 6;
    if (
      typeof binding.catalog !== "string" ||
      !/^[a-f0-9]{64}$/.test(binding.catalog) ||
      !Array.isArray(names) ||
      names.length !== count ||
      Reflect.ownKeys(names).length !== count + 1
    )
      return invalid();
    selection = { catalog: binding.catalog, names: Array.from(names, (v) => text(v, 200)) };
  }
  return {
    clientLineKey: text(row.clientLineKey, 100),
    ...(selection && { selection }),
    label: text(row.label, 200),
    quantity: integer(row.quantity, 10000),
    productKey,
    actionCode: choice(row.actionCode, serviceProductMap[productKey].actions),
    unit: choice(row.unit, ["per-action", "per-hour"] as const),
    priceID: id(row.priceID),
    capabilityID: id(row.capabilityID),
    serviceWindow: {
      city: choice(window.city, ["shanghai"] as const),
      language: choice(
        window.language,
        catalogLanguages.map((l) => l.code),
      ),
      startsAt,
      endsAt,
    },
    fulfillment,
    responsibility: {
      execution,
      undertaking: party(roles.undertaking, ["company", "provider", "staff", "manual"]),
      contracting: party(roles.contracting, ["company", "provider", "staff", "manual"]),
      payee,
      aftercare: party(roles.aftercare, ["company", "provider", "staff", "manual"]),
      huaCommitment: {
        ...party(commitment, ["company"], true),
        limitations: text(commitment.limitations, 2000),
      },
    },
    paymentArrangement: {
      kind,
      thirdPartyFeeNote: text(payment.thirdPartyFeeNote, 2000),
      depositNote: text(payment.depositNote, 2000),
      collection,
    },
    adjustment,
    conditionsAcknowledgement:
      row.conditionsAcknowledgement === null ? null : text(row.conditionsAcknowledgement, 2000),
    ...(Object.hasOwn(row, "costVersionID")
      ? { costVersionID: row.costVersionID === null ? null : id(row.costVersionID) }
      : {}),
  };
}
export function parseQuoteV3Create(input: unknown, now: string): QuoteV3CreateIntent {
  const clock = instant(now);
  const row = object(input, [
    "protocol",
    "action",
    "expectedActorID",
    "caseID",
    "expectedCaseRevision",
    "operationKey",
    "quote",
    "source",
  ]);
  const quote = object(row.quote, [
    "title",
    "scope",
    "included",
    "excluded",
    "terms",
    "currency",
    "expiresAt",
    "termsSource",
    "lines",
  ]);
  const expiresAt = instant(quote.expiresAt);
  if (expiresAt <= clock || Date.parse(expiresAt) > Date.parse(clock) + 366 * 86400000)
    return invalid();
  const rawLines = quote.lines;
  if (!Array.isArray(rawLines)) return invalid();
  const count = integer(rawLines.length, 30);
  if (Reflect.ownKeys(rawLines).length !== count + 1) return invalid();
  const lines: QuoteV3LineIntent[] = [];
  for (let index = 0; index < count; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(rawLines, String(index));
    if (!descriptor?.enumerable || !("value" in descriptor)) return invalid();
    lines.push(readLine(descriptor.value, clock));
  }
  if (new Set(lines.map((line) => line.clientLineKey)).size !== lines.length) return invalid();
  const adjustedLowerBound = lines.reduce(
    (sum, line) => sum + line.quantity * (line.adjustment?.unitMinor ?? 0),
    0,
  );
  if (!Number.isSafeInteger(adjustedLowerBound) || adjustedLowerBound > 1000000000)
    return invalid();
  if (
    typeof row.operationKey !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      row.operationKey,
    )
  )
    return invalid();
  let source: QuoteV3CreateIntent["source"];
  if (Object.hasOwn(row, "source")) {
    const detail = object(row.source, ["baseQuoteID", "sourceUpdatedAt"]);
    source = {
      baseQuoteID: id(detail.baseQuoteID),
      sourceUpdatedAt: instant(detail.sourceUpdatedAt),
    };
  }
  return {
    protocol: choice(row.protocol, ["quote-v3"] as const),
    action: choice(row.action, ["quote"] as const),
    expectedActorID: id(row.expectedActorID),
    caseID: id(row.caseID),
    expectedCaseRevision: integer(row.expectedCaseRevision, Number.MAX_SAFE_INTEGER),
    operationKey: row.operationKey.toLowerCase(),
    quote: {
      title: text(quote.title, 200),
      scope: text(quote.scope),
      included: text(quote.included),
      excluded: text(quote.excluded),
      terms: text(quote.terms),
      currency: choice(quote.currency, quoteCurrencies),
      expiresAt,
      termsSource: termsSource(quote.termsSource),
      lines,
    },
    ...(source ? { source } : {}),
  };
}

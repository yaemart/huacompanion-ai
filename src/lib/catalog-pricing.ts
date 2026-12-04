import { createHash } from "node:crypto";
import { quoteCurrencies } from "./business.ts";
import { quoteTime } from "./quote-time.ts";

const product = <T extends string>(category: "arrival" | "transport", actions: T[]) =>
  Object.freeze({ category, actions: Object.freeze(actions) });
export const serviceProductMap = Object.freeze({
  "sh-arrival-assistance": product("arrival", [
    "arrival-checklist",
    "arrival-coordination",
    "life-orientation",
  ]),
  "sh-driving-assistance": product("transport", [
    "driving-screening",
    "driving-materials",
    "driving-translation",
    "driving-booking",
    "driving-accompaniment",
  ]),
  "sh-car-rental-coordination": product("transport", [
    "rental-needs",
    "rental-terms",
    "rental-handover",
  ]),
});
export type ProductKey = keyof typeof serviceProductMap;
export type VersionKind = "price" | "cost";
export type VersionState = "draft" | "review" | "effective" | "retired";
const actions = ["create-draft", "revise-draft", "submit", "approve", "reject", "retire"] as const;
const phaseNames = ["presale", "preparation", "travel-wait", "onsite", "aftercare"] as const;
const expenseNames = ["supplier", "transport", "acquisition", "other"] as const;
const scopeNames = [
  "included",
  "excluded",
  "materialsPolicyRef",
  "responseWindow",
  "overage",
  "deliverables",
] as const;
type Currency = (typeof quoteCurrencies)[number];
type Labor = Record<
  (typeof phaseNames)[number],
  { minutes: number | null; hourlyMinor: number | null }
>;
type Expense = {
  kind: "amount" | "included-in-supplier" | "not-applicable" | "unknown";
  minor: number | null;
  reason: string | null;
};
type Expenses = Record<(typeof expenseNames)[number], Expense>;
export type CostEstimateInput = {
  currency: Currency;
  labor: Labor | null;
  expenses: Expenses | null;
};
export type CostEstimate = { currency: Currency; totalMinor: number | null; missing: string[] };

function invalid(): never {
  throw new Error("Invalid catalog pricing input");
}
function object(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) return invalid();
  if (Reflect.ownKeys(value).some((key) => typeof key !== "string" || !fields.includes(key)))
    return invalid();
  return value as Record<string, unknown>;
}
function text(value: unknown, max = 4000): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) return invalid();
  return value.trim();
}
function integer(value: unknown, max = Number.MAX_SAFE_INTEGER, min = 0): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max)
    return invalid();
  return value;
}
const positiveID = (value: unknown) => integer(value, Number.MAX_SAFE_INTEGER, 1);
function choice<T extends string>(value: unknown, choices: readonly T[]): T {
  const candidate = text(value);
  return choices.find((item) => item === candidate) ?? invalid();
}
function nullable<T>(value: unknown, read: (value: unknown) => T, complete: boolean): T | null {
  return value == null && !complete ? null : read(value);
}
export function catalogInstant(value: unknown): string {
  const input = text(value, 100);
  const fraction = /\.(\d+)/.exec(input)?.[1] ?? "";
  if (/[1-9]/.test(fraction.slice(3))) return invalid();
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(input)) return invalid();
  const time = quoteTime(input);
  if (!Number.isFinite(time)) return invalid();
  const canonical = new Date(time).toISOString();
  return /^[0-9]{4}-/.test(canonical) && !canonical.startsWith("0000-") ? canonical : invalid();
}
const commonFields = [
  "productKey",
  "actionCode",
  "teamID",
  "currency",
  "unit",
  "validFrom",
  "validUntil",
];
function common(input: Record<string, unknown>, complete: boolean) {
  const productKey = choice(input.productKey, Object.keys(serviceProductMap) as ProductKey[]);
  const actionCode = choice(
    input.actionCode,
    serviceProductMap[productKey].actions as readonly string[],
  );
  const validFrom = nullable(input.validFrom, catalogInstant, complete);
  const validUntil = nullable(input.validUntil, catalogInstant, complete);
  if (validFrom && validUntil && validFrom >= validUntil) return invalid();
  return {
    productKey,
    actionCode,
    teamID: positiveID(input.teamID),
    currency: choice(input.currency, quoteCurrencies),
    unit: choice(input.unit, ["per-action", "per-hour"] as const),
    validFrom,
    validUntil,
  };
}
function scope(value: unknown, complete: boolean) {
  if (value == null && !complete) return null;
  const input = object(value, scopeNames);
  return Object.fromEntries(
    scopeNames.map((name) => [name, nullable(input[name], text, complete)]),
  ) as Record<(typeof scopeNames)[number], string | null>;
}
function readLabor(value: unknown, complete: boolean): Labor | null {
  if (value == null && !complete) return null;
  const input = object(value, phaseNames);
  return Object.fromEntries(
    phaseNames.map((name) => {
      const row = object(input[name], ["minutes", "hourlyMinor"]);
      return [
        name,
        {
          minutes: nullable(row.minutes, (v) => integer(v, 100000), complete),
          hourlyMinor: nullable(row.hourlyMinor, (v) => integer(v, 100000000), complete),
        },
      ];
    }),
  ) as Labor;
}
function readExpenses(value: unknown, complete: boolean): Expenses | null {
  if (value == null && !complete) return null;
  const input = object(value, expenseNames);
  const result = Object.fromEntries(
    expenseNames.map((name) => {
      const row = object(input[name], ["kind", "minor", "reason"]);
      const kind = choice(row.kind, [
        "amount",
        "included-in-supplier",
        "not-applicable",
        "unknown",
      ] as const);
      const reason = nullable(row.reason, (v) => text(v, 1000), false);
      if (
        (complete && kind === "unknown") ||
        ((kind === "included-in-supplier" || kind === "not-applicable") && !reason)
      )
        return invalid();
      if (kind !== "amount" && row.minor !== null) return invalid();
      return [
        name,
        { kind, minor: kind === "amount" ? integer(row.minor, 1000000000) : null, reason },
      ];
    }),
  ) as Expenses;
  if (
    expenseNames.some((name) => result[name].kind === "included-in-supplier") &&
    result.supplier.kind !== "amount"
  )
    return invalid();
  return result;
}
function priceDraft(value: unknown, complete: boolean) {
  const input = object(value, [
    ...commonFields,
    "priceMode",
    "baseMinor",
    "taxNote",
    "priceConditions",
    "scopeSnapshot",
  ]);
  const base = common(input, complete);
  const priceMode = nullable(
    input.priceMode,
    (v) => choice(v, ["fixed", "from"] as const),
    complete,
  );
  const priceConditions = nullable(input.priceConditions, text, false);
  if (complete && priceMode === "from" && !priceConditions) return invalid();
  const scopeSnapshot = scope(input.scopeSnapshot, complete);
  const values = scopeSnapshot && scopeNames.map((name) => scopeSnapshot[name]);
  const scopeRevision =
    values && values.every((v) => v !== null)
      ? createHash("sha256").update(JSON.stringify(values)).digest("hex")
      : null;
  return {
    ...base,
    kind: "price" as const,
    priceMode,
    baseMinor: nullable(input.baseMinor, (v) => integer(v, 100000000), complete),
    taxNote: nullable(input.taxNote, text, complete),
    priceConditions,
    scopeSnapshot,
    scopeRevision,
  };
}
function costDraft(value: unknown, complete: boolean) {
  const input = object(value, [
    ...commonFields,
    "scopeRevision",
    "fulfillment",
    "subjectType",
    "subjectID",
    "capabilityID",
    "labor",
    "expenses",
  ]);
  const base = common(input, complete);
  const fulfillment = nullable(
    input.fulfillment,
    (v) => choice(v, ["direct", "supplier", "professional-coordination"] as const),
    complete,
  );
  const subjectType = nullable(
    input.subjectType,
    (v) => choice(v, ["staff", "provider"] as const),
    complete,
  );
  const subjectID = nullable(input.subjectID, positiveID, complete);
  const capabilityID = nullable(input.capabilityID, positiveID, complete);
  if (
    (fulfillment === "direct" && subjectType === "provider") ||
    (fulfillment === "supplier" && subjectType === "staff")
  )
    return invalid();
  const scopeRevision = nullable(
    input.scopeRevision,
    (v) => {
      const digest = text(v, 64);
      return /^[a-f0-9]{64}$/.test(digest) ? digest : invalid();
    },
    complete,
  );
  const labor = readLabor(input.labor, complete);
  const expenses = readExpenses(input.expenses, complete);
  estimateCatalogCost({ currency: base.currency, labor, expenses });
  return {
    ...base,
    kind: "cost" as const,
    scopeRevision,
    fulfillment,
    subjectType,
    subjectID,
    capabilityID,
    scenarioKey:
      fulfillment && subjectType && subjectID && capabilityID
        ? `${fulfillment}:${subjectType}:${subjectID}:${capabilityID}`
        : null,
    labor,
    expenses,
  };
}
export type VersionDraft = ReturnType<typeof priceDraft> | ReturnType<typeof costDraft>;
export function validateVersionDraft<K extends VersionKind>(
  kind: K,
  value: unknown,
  complete: boolean,
): Extract<VersionDraft, { kind: K }> {
  return (
    choice(kind, ["price", "cost"] as const) === "price"
      ? priceDraft(value, complete)
      : costDraft(value, complete)
  ) as Extract<VersionDraft, { kind: K }>;
}
export type VersionCommand = {
  kind: VersionKind;
  action: (typeof actions)[number];
  operationKey: string;
  expectedRevision: number;
  target?: number;
  draft?: VersionDraft;
  reason?: string;
};
export function parseVersionCommand(value: unknown): VersionCommand {
  const input = object(value, [
    "kind",
    "action",
    "operationKey",
    "expectedRevision",
    "target",
    "draft",
    "reason",
  ]);
  const kind = choice(input.kind, ["price", "cost"] as const);
  const action = choice(input.action, actions);
  const operationKey = text(input.operationKey, 36).toLowerCase();
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(operationKey)
  )
    return invalid();
  const expectedRevision = integer(input.expectedRevision);
  const result: VersionCommand = { kind, action, operationKey, expectedRevision };
  if (action === "create-draft") {
    if (expectedRevision !== 0 || Object.hasOwn(input, "target")) return invalid();
  } else {
    if (!expectedRevision) return invalid();
    result.target = positiveID(input.target);
  }
  if (action === "create-draft" || action === "revise-draft")
    result.draft = validateVersionDraft(kind, input.draft, false);
  else if (Object.hasOwn(input, "draft")) return invalid();
  if (["approve", "reject", "retire"].includes(action) || Object.hasOwn(input, "reason"))
    result.reason = text(input.reason, 2000);
  return result;
}

const transitions = [
  ["draft", "revise-draft", "draft"],
  ["draft", "submit", "review"],
  ["review", "approve", "effective"],
  ["review", "reject", "draft"],
  ["effective", "retire", "retired"],
] as const;
export function nextVersionState(
  state: VersionState,
  action: VersionCommand["action"],
): VersionState {
  return (
    transitions.find(([from, command]) => from === state && command === action)?.[2] ?? invalid()
  );
}
type VersionWindow = { validFrom: string | null; validUntil: string | null };
function interval(value: VersionWindow) {
  const start = Date.parse(catalogInstant(value.validFrom)),
    end = Date.parse(catalogInstant(value.validUntil));
  if (start >= end) return invalid();
  return { start, end };
}
/** Temporal predicate only: approval, access and capability checks belong to the caller. */
export function versionUsable(
  version: VersionWindow & { state: VersionState },
  now: string,
): boolean {
  try {
    const { start, end } = interval(version);
    const current = Date.parse(catalogInstant(now));
    return version.state === "effective" && start <= current && current < end;
  } catch {
    return false;
  }
}
export function versionIntervalsOverlap(a: VersionWindow, b: VersionWindow): boolean {
  const first = interval(a),
    second = interval(b);
  return first.start < second.end && second.start < first.end;
}
export function estimateCatalogCost(value: CostEstimateInput): CostEstimate {
  const input = object(value, ["currency", "labor", "expenses"]);
  const currency = choice(input.currency, quoteCurrencies);
  const labor = readLabor(input.labor, false),
    expenses = readExpenses(input.expenses, false);
  const missing: string[] = [];
  let totalMinor = 0;
  const add = (amount: number) => {
    totalMinor = integer(totalMinor + amount, 1000000000);
  };
  for (const phase of phaseNames) {
    const minutes = labor?.[phase].minutes,
      hourly = labor?.[phase].hourlyMinor;
    if (minutes == null) missing.push(`labor.${phase}.minutes`);
    if (hourly == null) missing.push(`labor.${phase}.hourlyMinor`);
    if (minutes != null && hourly != null) add(Math.ceil(integer(minutes * hourly) / 60));
  }
  for (const name of expenseNames) {
    const part = expenses?.[name];
    if (!part || part.kind === "unknown") missing.push(`expenses.${name}`);
    else if (part.kind === "amount") add(part.minor!);
  }
  return { currency, totalMinor: missing.length ? null : totalMinor, missing };
}

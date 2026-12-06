import { isDeepStrictEqual } from "node:util";
import { quoteCurrencies } from "./business.ts";
import { catalogLanguages } from "./catalog-options.ts";
import {
  catalogInstant,
  serviceProductMap,
  type ProductKey,
  type VersionDraft,
} from "./catalog-pricing.ts";
import { normalizeVersionRecord } from "./catalog-version-storage.ts";

const fields = [
  "expectedActorID",
  "teamID",
  "productKey",
  "actionCode",
  "currency",
  "unit",
  "city",
  "language",
  "startsAt",
  "endsAt",
] as const;
type Currency = (typeof quoteCurrencies)[number];
type Unit = "per-action" | "per-hour";
type Language = (typeof catalogLanguages)[number]["code"];
export type CatalogVersionOptionsQuery = {
  expectedActorID: number;
  teamID: number;
  productKey: ProductKey;
  actionCode: string;
  currency: Currency;
  unit: Unit;
  city: "shanghai";
  language: Language;
  startsAt: string;
  endsAt: string;
};
type PriceDefinition = Extract<VersionDraft, { kind: "price" }>;
export type PriceOption = {
  id: number;
  version: number;
  productKey: ProductKey;
  actionCode: string;
  currency: Currency;
  unit: Unit;
  priceMode: "fixed" | "from";
  baseMinor: number | null;
  taxNote: string;
  priceConditions: string | null;
  scopeSnapshot: NonNullable<PriceDefinition["scopeSnapshot"]>;
  validFrom: string;
  validUntil: string;
};

function invalid(): never {
  throw new Error("Invalid catalog version options query");
}
function object(value: unknown, allowed: readonly string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) return invalid();
  if (Reflect.ownKeys(value).some((key) => typeof key !== "string" || !allowed.includes(key)))
    return invalid();
  return value as Record<string, unknown>;
}
function positiveID(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > 2147483647)
    return invalid();
  return value;
}
function choice<T extends string>(value: unknown, values: readonly T[]): T {
  return typeof value === "string" && values.includes(value as T) ? (value as T) : invalid();
}
export function parseCatalogVersionOptions(value: unknown): CatalogVersionOptionsQuery {
  const input = object(value, fields);
  const productKey = choice(input.productKey, Object.keys(serviceProductMap) as ProductKey[]);
  const actionCode = choice(input.actionCode, serviceProductMap[productKey].actions);
  const startsAt = catalogInstant(input.startsAt);
  const endsAt = catalogInstant(input.endsAt);
  if (startsAt >= endsAt) return invalid();
  return {
    expectedActorID: positiveID(input.expectedActorID),
    teamID: positiveID(input.teamID),
    productKey,
    actionCode,
    currency: choice(input.currency, quoteCurrencies),
    unit: choice(input.unit, ["per-action", "per-hour"] as const),
    city: choice(input.city, ["shanghai"] as const),
    language: choice(
      input.language,
      catalogLanguages.map((language) => language.code),
    ),
    startsAt,
    endsAt,
  };
}
function storedPrice(row: unknown) {
  const input = object(row, Reflect.ownKeys((row ?? {}) as object) as string[]);
  const stored = normalizeVersionRecord("price", input, "read");
  if (Object.entries(stored).some(([key, value]) => !isDeepStrictEqual(input[key], value)))
    return invalid();
  positiveID(input.id);
  return { row: input, stored, definition: stored.definition as PriceDefinition };
}
export function priceVersionCoversWindow(
  version: unknown,
  request: CatalogVersionOptionsQuery,
  now: string,
): boolean {
  try {
    const query = parseCatalogVersionOptions(request);
    const current = Date.parse(catalogInstant(now));
    const { row, stored, definition } = storedPrice(version);
    const start = Date.parse(query.startsAt);
    const end = Date.parse(query.endsAt);
    const from = Date.parse(definition.validFrom ?? "");
    const until = Date.parse(definition.validUntil ?? "");
    return (
      stored.state === "effective" &&
      stored.team === query.teamID &&
      stored.productKey === query.productKey &&
      stored.actionCode === query.actionCode &&
      stored.currency === query.currency &&
      stored.unit === query.unit &&
      Number.isFinite(current) &&
      start >= current &&
      Number.isFinite(from) &&
      Number.isFinite(until) &&
      from <= start &&
      end < until &&
      row.state === "effective"
    );
  } catch {
    return false;
  }
}
export function uniqueCatalogPriceOption(
  rows: readonly unknown[],
  request: CatalogVersionOptionsQuery,
  now: string,
): PriceOption | null {
  const matches = rows.flatMap((row) => {
    const option = projectCatalogPriceOption(row);
    return priceVersionCoversWindow(row, request, now) ? [option] : [];
  });
  if (matches.length > 1) return invalid();
  return matches[0] ?? null;
}
export function projectCatalogPriceOption(value: unknown): PriceOption {
  const { row, stored, definition } = storedPrice(value);
  if (
    stored.state !== "effective" ||
    !definition.validFrom ||
    !definition.validUntil ||
    !definition.priceMode ||
    !definition.taxNote ||
    !definition.scopeSnapshot
  )
    return invalid();
  return {
    id: positiveID(row.id),
    version: stored.version,
    productKey: definition.productKey,
    actionCode: definition.actionCode,
    currency: definition.currency,
    unit: definition.unit,
    priceMode: definition.priceMode,
    baseMinor: definition.baseMinor,
    taxNote: definition.taxNote,
    priceConditions: definition.priceConditions,
    scopeSnapshot: structuredClone(definition.scopeSnapshot),
    validFrom: definition.validFrom,
    validUntil: definition.validUntil,
  };
}

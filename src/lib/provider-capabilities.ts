import { relationID } from "../cms/access.ts";
import { catalogLanguages } from "./catalog-options.ts";
import { catalogInstant, serviceProductMap, type ProductKey } from "./catalog-pricing.ts";

export const capabilityFields = [
  "team",
  "subjectType",
  "staff",
  "provider",
  "owner",
  "productKey",
  "actionCode",
  "city",
  "languages",
  "qualificationBasis",
  "checkedBy",
  "checkedAt",
  "validFrom",
  "validUntil",
  "reviewDueAt",
  "reviewState",
  "accepting",
  "backup",
] as const;
function invalid(): never {
  throw Error("Invalid capability definition");
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const proto = Object.getPrototypeOf(value);
  if (proto !== null && proto !== Object.prototype) return invalid();
  return value as Record<string, unknown>;
}
function id(value: unknown): number {
  const n = relationID(value);
  return typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : invalid();
}
function text(value: unknown): string {
  return typeof value === "string" && value.trim() && value.length <= 4000
    ? value.trim()
    : invalid();
}
function choice<T extends string>(value: unknown, options: readonly T[]): T {
  return options.find((v) => v === text(value)) ?? invalid();
}
const optional = <T>(value: unknown, parse: (value: unknown) => T): T | null =>
  value == null ? null : parse(value);
export function normalizeCapability(value: unknown) {
  const row = object(value);
  if (
    Reflect.ownKeys(row).some(
      (k) =>
        typeof k !== "string" || !capabilityFields.includes(k as (typeof capabilityFields)[number]),
    )
  )
    return invalid();
  const productKey = choice(row.productKey, Object.keys(serviceProductMap) as ProductKey[]);
  const actionCode = choice(
    row.actionCode,
    serviceProductMap[productKey].actions as readonly string[],
  );
  const subjectType = choice(row.subjectType, ["staff", "provider"] as const);
  const staff = optional(row.staff, id),
    provider = optional(row.provider, id);
  if (subjectType === "staff" ? !staff || provider !== null : !provider || staff !== null)
    return invalid();
  if (!Array.isArray(row.languages) || !row.languages.length || row.languages.length > 7)
    return invalid();
  const languageValues = row.languages;
  const languages = Array.from({ length: languageValues.length }, (_, index) =>
    choice(
      languageValues[index],
      catalogLanguages.map((l) => l.code),
    ),
  );
  if (new Set(languages).size !== languages.length) return invalid();
  const result = {
    team: id(row.team),
    subjectType,
    staff,
    provider,
    owner: id(row.owner),
    productKey,
    actionCode,
    city: choice(row.city, ["shanghai"] as const),
    languages,
    qualificationBasis: optional(row.qualificationBasis, text),
    checkedBy: optional(row.checkedBy, id),
    checkedAt: optional(row.checkedAt, catalogInstant),
    validFrom: optional(row.validFrom, catalogInstant),
    validUntil: optional(row.validUntil, catalogInstant),
    reviewDueAt: optional(row.reviewDueAt, catalogInstant),
    reviewState: choice(row.reviewState, ["draft", "verified", "rejected"] as const),
    accepting: choice(row.accepting, ["open", "paused"] as const),
    backup: optional(row.backup, id),
  };
  if (
    (result.validFrom && result.validUntil && result.validFrom >= result.validUntil) ||
    (result.checkedAt && result.reviewDueAt && result.checkedAt >= result.reviewDueAt)
  )
    return invalid();
  if (
    result.reviewState === "verified" &&
    [
      result.qualificationBasis,
      result.checkedBy,
      result.checkedAt,
      result.validFrom,
      result.validUntil,
      result.reviewDueAt,
    ].some((v) => v === null)
  )
    return invalid();
  return result;
}
export type CapabilityDefinition = ReturnType<typeof normalizeCapability>;
export type CapabilityCandidate = {
  id: number;
  definition: CapabilityDefinition;
  subject: {
    kind: "staff" | "provider";
    id: number;
    team: number;
    active?: boolean;
    status?: string;
  };
  owner: { id: number; team: number; active: boolean };
};
export type CapabilityRequest = {
  productKey: string;
  actionCode: string;
  city: string;
  language: string;
  startsAt: string;
  endsAt: string;
  now: string;
  requireBackup: boolean;
};
/** Eligibility only; callers must load current projections through their authorized service. */
export function capabilityUsable(candidate: unknown, request: unknown, backup?: unknown) {
  const denied = (reason: string) => ({ eligible: false, reasons: [reason] });
  try {
    const req = object(request);
    if (
      typeof req.requireBackup !== "boolean" ||
      ["productKey", "actionCode", "city", "language"].some(
        (key) => typeof req[key] !== "string" || !req[key],
      )
    )
      return denied("invalid");
    const now = catalogInstant(req.now),
      start = catalogInstant(req.startsAt),
      end = catalogInstant(req.endsAt);
    const check = (value: unknown): string | null => {
      const c = object(value),
        d = normalizeCapability(c.definition);
      const s = object(c.subject),
        owner = object(c.owner);
      if (d.backup === id(c.id)) return "backup";
      if (d.reviewState !== "verified" || d.accepting !== "open" || d.checkedAt! > now)
        return "qualification";
      if (
        s.kind !== d.subjectType ||
        s.id !== (d.staff ?? d.provider) ||
        s.team !== d.team ||
        owner.id !== d.owner ||
        owner.team !== d.team ||
        owner.active !== true ||
        (s.kind === "staff"
          ? s.active !== true
          : !["verified", "contracted"].includes(s.status as string))
      )
        return "subject";
      if (
        req.productKey !== d.productKey ||
        req.actionCode !== d.actionCode ||
        req.city !== d.city ||
        !d.languages.includes(req.language as (typeof d.languages)[number])
      )
        return "scope";
      if (
        start < now ||
        start >= end ||
        d.validFrom! > start ||
        end >= d.validUntil! ||
        end >= d.reviewDueAt!
      )
        return "window";
      return null;
    };
    const reason = check(candidate);
    if (reason) return denied(reason);
    if (req.requireBackup) {
      const c = object(candidate),
        d = normalizeCapability(c.definition),
        b = object(backup),
        bd = normalizeCapability(b.definition);
      if (
        id(b.id) !== d.backup ||
        b.id === c.id ||
        bd.team !== d.team ||
        (bd.subjectType === d.subjectType &&
          (bd.staff ?? bd.provider) === (d.staff ?? d.provider)) ||
        check(b)
      )
        return denied("backup");
    }
    return { eligible: true, reasons: [] };
  } catch {
    return denied("invalid");
  }
}

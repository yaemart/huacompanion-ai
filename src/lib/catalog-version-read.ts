import { isDeepStrictEqual } from "node:util";
import type { VersionKind } from "./catalog-pricing.ts";
import { normalizeVersionRecord } from "./catalog-version-storage.ts";
function invalid(): never {
  throw Error("Invalid catalog maintenance read");
}
function integer(value: unknown, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max)
    return invalid();
  return value;
}
export function parseVersionRead(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  if (![null, Object.prototype].includes(Object.getPrototypeOf(value))) return invalid();
  const allowed = ["expectedActorID", "teamID", "kind", "page", "limit"];
  if (Reflect.ownKeys(value).some((k) => typeof k !== "string" || !allowed.includes(k)))
    return invalid();
  const v = value as Record<string, unknown>;
  if (v.kind !== "price" && v.kind !== "cost") return invalid();
  return {
    expectedActorID: integer(v.expectedActorID, 2147483647),
    teamID: integer(v.teamID, 2147483647),
    kind: v.kind as VersionKind,
    page: Object.hasOwn(v, "page") ? integer(v.page, 100000) : 1,
    limit: Object.hasOwn(v, "limit") ? integer(v.limit, 50) : 20,
  };
}
export function projectCatalogVersion(kind: VersionKind, row: Record<string, unknown>) {
  const d = normalizeVersionRecord(kind, row, "read");
  if (Object.entries(d).some(([key, value]) => !isDeepStrictEqual(row[key], value)))
    return invalid();
  return {
    id: integer(row.id, 2147483647),
    kind,
    teamID: d.team,
    creatorID: d.owner,
    version: d.version,
    revision: d.revision,
    state: d.state,
    reviewerID: d.reviewedBy,
    reviewedAt: d.reviewedAt,
    reviewReason: d.reviewReason,
    retireReason: d.retireReason,
    definition: structuredClone(d.definition),
  };
}

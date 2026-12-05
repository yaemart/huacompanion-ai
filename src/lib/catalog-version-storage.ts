import { isDeepStrictEqual } from "node:util";
import {
  catalogInstant,
  nextVersionState,
  validateVersionDraft,
  type VersionKind,
  type VersionState,
  type VersionDraft,
} from "./catalog-pricing.ts";
const states = ["draft", "review", "effective", "retired"] as const;
function invalid(): never {
  throw new Error("Invalid stored catalog version");
}
function integer(value: unknown, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > max)
    return invalid();
  return value;
}
const id = (value: unknown) => integer(value, 2147483647);
function reason(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string" || !value.trim() || value.length > 2000) return invalid();
  return value.trim();
}
export function normalizeVersionRecord(
  kind: VersionKind,
  row: Record<string, unknown>,
  original?: Record<string, unknown> | "read",
) {
  const state = states.find((v) => v === row.state) ?? invalid();
  if (!row.definition || typeof row.definition !== "object") return invalid();
  const input = { ...row.definition } as Record<string, unknown>;
  delete input.kind;
  delete input[kind === "price" ? "scopeRevision" : "scenarioKey"];
  const definition = validateVersionDraft(kind, input, state !== "draft");
  if (!isDeepStrictEqual(row.definition, definition)) return invalid();
  id(definition.teamID);
  if (definition.kind === "cost")
    for (const value of [definition.subjectID, definition.capabilityID])
      if (value !== null) id(value);
  const owner = id(row.owner),
    version = integer(row.version),
    revision = integer(row.revision),
    reviewedBy = row.reviewedBy == null ? null : id(row.reviewedBy),
    reviewedAt = row.reviewedAt == null ? null : catalogInstant(row.reviewedAt),
    reviewReason = reason(row.reviewReason),
    retireReason = reason(row.retireReason);
  if (reviewedAt !== (row.reviewedAt ?? null)) return invalid();
  const approved = state === "effective" || state === "retired";
  if (
    approved
      ? !reviewedBy || reviewedBy === owner || !reviewedAt || !reviewReason
      : reviewedBy !== null || reviewedAt !== null || reviewReason !== null
  )
    return invalid();
  if (state === "retired" ? !retireReason : retireReason !== null) return invalid();
  const identity = (d: typeof definition) =>
    JSON.stringify([d.teamID, d.productKey, d.actionCode, d.currency, d.unit]);
  if (original && original !== "read") {
    const old = original.definition as typeof definition;
    if (
      owner !== original.owner ||
      version !== original.version ||
      revision !== Number(original.revision) + 1 ||
      old.kind !== kind ||
      identity(old) !== identity(definition)
    )
      return invalid();
    const action =
      state === "draft"
        ? original.state === "review"
          ? "reject"
          : "revise-draft"
        : state === "review"
          ? "submit"
          : state === "effective"
            ? "approve"
            : "retire";
    if (nextVersionState(original.state as VersionState, action) !== state) return invalid();
    if (!(original.state === "draft" && state === "draft") && !isDeepStrictEqual(old, definition))
      return invalid();
    if (
      original.state === "effective" &&
      ["reviewedBy", "reviewedAt", "reviewReason"].some((key) => row[key] !== original[key])
    )
      return invalid();
  } else if (original !== "read" && (state !== "draft" || revision !== 1)) return invalid();
  return {
    owner,
    version,
    revision,
    state,
    reviewedBy,
    reviewedAt,
    reviewReason,
    retireReason,
    definition,
    ...versionStorageProjection(definition),
  };
}

export function versionStorageProjection(definition: VersionDraft) {
  return {
    team: definition.teamID,
    productKey: definition.productKey,
    actionCode: definition.actionCode,
    currency: definition.currency,
    unit: definition.unit,
    validFrom: definition.validFrom,
    validUntil: definition.validUntil,
    scopeRevision: definition.scopeRevision,
    ...(definition.kind === "cost"
      ? {
          scenarioKey: definition.scenarioKey,
          staff: definition.subjectType === "staff" ? definition.subjectID : null,
          provider: definition.subjectType === "provider" ? definition.subjectID : null,
          capability: definition.capabilityID,
        }
      : {}),
  };
}

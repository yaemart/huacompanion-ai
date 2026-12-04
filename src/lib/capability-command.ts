import { capabilityFields, normalizeCapability } from "./provider-capabilities.ts";
import type { CapabilityDefinition } from "./provider-capabilities.ts";

const actions = ["create", "revise", "verify", "reject", "pause"] as const;
export type CapabilityCommand = {
  action: (typeof actions)[number];
  operationKey: string;
  expectedActorID: number;
  teamID: number;
  expectedRevision: number;
  reason: string;
  id?: number;
  definition?: CapabilityDefinition;
};
export type CapabilityReceipt = {
  operationKey: string;
  id: number;
  revision: number;
  replayed: boolean;
};
const editable = capabilityFields.filter(
  (key) => !["team", "checkedBy", "checkedAt", "reviewState", "accepting"].includes(key),
);
function invalid(): never {
  throw Error("Invalid capability command");
}
function object(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const proto = Object.getPrototypeOf(value);
  if (proto !== null && proto !== Object.prototype) return invalid();
  if (Reflect.ownKeys(value).some((key) => typeof key !== "string" || !fields.includes(key)))
    return invalid();
  return value as Record<string, unknown>;
}
function id(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 2147483647)
    return invalid();
  return value;
}
export function parseCapabilityCommand(input: unknown): CapabilityCommand {
  const row = object(input, [
    "action",
    "operationKey",
    "expectedActorID",
    "teamID",
    "expectedRevision",
    "reason",
    "id",
    "draft",
  ]);
  const action = actions.find((action) => action === row.action) ?? invalid();
  const writesDraft = action === "create" || action === "revise";
  if ((action === "create" && "id" in row) || (!writesDraft && "draft" in row)) return invalid();
  if (new TextEncoder().encode(JSON.stringify(row)).length > 32768) return invalid();
  if (
    typeof row.operationKey !== "string" ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(row.operationKey)
  )
    return invalid();
  if (
    !Number.isSafeInteger(row.expectedRevision) ||
    (action === "create" ? row.expectedRevision !== 0 : Number(row.expectedRevision) < 1) ||
    typeof row.reason !== "string" ||
    !row.reason.trim() ||
    row.reason.trim().length > 2000
  )
    return invalid();
  const teamID = id(row.teamID);
  let definition: CapabilityDefinition | undefined;
  if (writesDraft) {
    const draft = object(row.draft, editable);
    if (editable.some((key) => !Object.hasOwn(draft, key) || draft[key] === undefined))
      return invalid();
    for (const key of ["staff", "provider", "owner", "backup"])
      if (draft[key] != null) id(draft[key]);
    definition = normalizeCapability({
      ...draft,
      team: teamID,
      checkedBy: null,
      checkedAt: null,
      reviewState: "draft",
      accepting: "paused",
    });
  }
  return {
    action,
    operationKey: row.operationKey.toLowerCase(),
    expectedActorID: id(row.expectedActorID),
    teamID,
    expectedRevision: row.expectedRevision as number,
    reason: row.reason.trim(),
    ...(action === "create" ? {} : { id: id(row.id) }),
    ...(definition ? { definition } : {}),
  };
}

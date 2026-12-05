import { parseVersionCommand, type VersionKind, type VersionState } from "./catalog-pricing.ts";
export type VersionReceipt = {
  operationKey: string;
  kind: VersionKind;
  id: number;
  revision: number;
  state: VersionState;
  replayed: boolean;
};
function invalid(): never {
  throw Error("Invalid catalog maintenance intent");
}
function id(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 2147483647)
    return invalid();
  return value;
}
function complete(raw: unknown, shape: object) {
  if (!raw || typeof raw !== "object") return invalid();
  for (const [key, value] of Object.entries(shape)) {
    if (!Object.hasOwn(raw, key) || Reflect.get(raw, key) === undefined) return invalid();
    if (value !== null && typeof value === "object") complete(Reflect.get(raw, key), value);
  }
}
export function parseCatalogIntent(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const proto = Object.getPrototypeOf(value);
  if (proto !== null && proto !== Object.prototype) return invalid();
  if (
    Reflect.ownKeys(value).some(
      (k) => !["expectedActorID", "teamID", "command"].includes(String(k)) || typeof k !== "string",
    )
  )
    return invalid();
  if (new TextEncoder().encode(JSON.stringify(value)).length > 262144) return invalid();
  const teamID = id(Reflect.get(value, "teamID"));
  const raw = Reflect.get(value, "command");
  const command = parseVersionCommand(raw);
  if (!command.reason) return invalid();
  if (command.target !== undefined) id(command.target);
  if (command.draft) {
    if (command.draft.teamID !== teamID) return invalid();
    const shape = { ...command.draft } as Record<string, unknown>;
    delete shape.kind;
    delete shape[command.kind === "price" ? "scopeRevision" : "scenarioKey"];
    complete(raw.draft, shape);
    if (command.draft.kind === "cost") {
      const d = command.draft;
      if (
        (d.subjectID === null) !== (d.subjectType === null) ||
        (d.capabilityID !== null && !d.subjectID)
      )
        return invalid();
      for (const key of [d.subjectID, d.capabilityID]) if (key !== null) id(key);
    }
  }
  return { expectedActorID: id(Reflect.get(value, "expectedActorID")), teamID, command };
}

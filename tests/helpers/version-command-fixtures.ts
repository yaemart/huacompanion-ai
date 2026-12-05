import { versionDraft } from "./version-storage-fixtures.ts";
import type { VersionKind } from "../../src/lib/catalog-pricing.ts";
export function versionIntent(kind: VersionKind = "price", teamID = 1, actorID = 2) {
  const draft = { ...versionDraft(kind, teamID) } as Record<string, unknown>;
  delete draft.kind;
  delete draft[kind === "price" ? "scopeRevision" : "scenarioKey"];
  return {
    expectedActorID: actorID,
    teamID,
    command: {
      kind,
      action: "create-draft",
      operationKey: "12345678-1234-4234-8234-123456789ABC",
      expectedRevision: 0,
      reason: " Fictional maintenance ",
      draft,
    },
  };
}

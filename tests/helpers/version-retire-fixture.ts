import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import { validateVersionDraft } from "../../src/lib/catalog-pricing";
import { normalizeVersionRecord } from "../../src/lib/catalog-version-storage";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { versionRecord } from "./version-storage-fixtures";
import { versionReadFixture } from "./version-read-fixture";
export async function versionRetireFixture(p: Payload) {
  const x = await versionReadFixture(p);
  let version = 5000;
  const context = { versionStorageToken };
  const fresh = async (kind: "price" | "cost" = "price", changes: Record<string, unknown> = {}) => {
    const source = kind === "price" ? x.prices[1] : x.costs[3];
    const d = normalizeVersionRecord(kind, { ...source }, "read").definition;
    const input = {
      ...d,
      ...(d.kind === "cost" ? { scopeRevision: x.prices[1].scopeRevision } : {}),
      ...changes,
    } as Record<string, unknown>;
    delete input.kind;
    delete input[kind === "price" ? "scopeRevision" : "scenarioKey"];
    const definition = validateVersionDraft(kind, input, false);
    const data = normalizeVersionRecord(kind, {
      ...versionRecord(kind),
      owner: x.manager.id,
      version: version++,
      definition,
    });
    const collection = kind === "price" ? "catalog-price-versions" : "catalog-cost-versions";
    const row = await p.create({ collection, data, context, depth: 0 });
    await p.update({ collection, id: row.id, context, data: { state: "review", revision: 2 } });
    await p.update({
      collection,
      id: row.id,
      context,
      data: {
        state: "effective",
        revision: 3,
        reviewedBy: x.admin.id,
        reviewedAt: "2026-12-05T00:00:00.000Z",
        reviewReason: "Fictional approved storage only",
      },
    });
    return { id: row.id, kind };
  };
  const intent = (target: { id: number; kind: "price" | "cost" }, actorID = x.manager.id) => ({
    expectedActorID: actorID,
    teamID: x.team.id,
    command: {
      kind: target.kind,
      action: "retire",
      operationKey: randomUUID(),
      target: target.id,
      expectedRevision: 3,
      reason: "Fictional explicit stop",
    },
  });
  return { ...x, fresh, intent };
}
export type RetireFixture = Awaited<ReturnType<typeof versionRetireFixture>>;

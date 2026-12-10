import { randomUUID } from "node:crypto";
import { reviewProvider } from "../../src/server/provider-review";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { validateVersionDraft } from "../../src/lib/catalog-pricing";
import { normalizeVersionRecord } from "../../src/lib/catalog-version-storage";
import { versionDraft, versionRecord } from "./version-storage-fixtures";
import type { quoteOptionsFixture } from "./quote-options-fixture";
import type { resolveQuoteCatalogInTransaction } from "../../src/server/business/quote-v3-catalog";
import type { CrmActor } from "../../src/server/crm/access";

export type AssemblyFixture = Awaited<ReturnType<typeof quoteOptionsFixture>>;
export type AssemblyResolve = (
  body?: unknown,
  actor?: CrmActor,
) => ReturnType<typeof resolveQuoteCatalogInTransaction>;
export async function assemblyProvider(f: AssemblyFixture, teamID = f.team.id) {
  const row = await f.p.create({
    collection: "providers",
    user: f.admin,
    data: {
      name: "Fictional contact",
      organisation: "Fictional independent provider",
      email: `${randomUUID()}@example.invalid`,
      phone: "000",
      city: "Shanghai",
      languages: "English",
      capabilities: "Fictional only",
      categories: ["business"],
      status: "applied",
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      team: teamID,
      owner: teamID === f.team.id ? f.operator.id : f.foreignOperator.id,
    },
  });
  await reviewProvider(f.p, f.admin, {
    id: row.id,
    key: randomUUID(),
    status: "verified",
    updatedAt: row.updatedAt,
    reason: "Fictional verified only",
  });
  return f.p.findByID({ collection: "providers", id: row.id, depth: 0 });
}
let costVersion = 0;
export async function assemblyCost(f: AssemblyFixture, changes: Record<string, unknown> = {}) {
  const input = { ...versionDraft("cost", f.team.id, f.operator.id, f.capability.id) } as Record<
    string,
    unknown
  >;
  delete input.kind;
  delete input.scenarioKey;
  const definition = validateVersionDraft(
    "cost",
    {
      ...input,
      validFrom: f.at(-24),
      validUntil: f.at(168),
      scopeRevision: f.price.scopeRevision,
      ...changes,
    },
    false,
  );
  const foreign = definition.teamID !== f.team.id;
  const row = await f.p.create({
    collection: "catalog-cost-versions",
    context: { versionStorageToken },
    data: normalizeVersionRecord("cost", {
      ...versionRecord("cost"),
      owner: foreign ? f.foreignOperator.id : f.operator.id,
      version: ++costVersion,
      definition,
    }),
  });
  await f.p.update({
    collection: "catalog-cost-versions",
    id: row.id,
    context: { versionStorageToken },
    data: { state: "review", revision: 2 },
  });
  return f.p.update({
    collection: "catalog-cost-versions",
    id: row.id,
    context: { versionStorageToken },
    data: {
      state: "effective",
      revision: 3,
      reviewedBy: foreign ? f.foreignManager.id : f.manager.id,
      reviewedAt: f.at(-1),
      reviewReason: "COST_ONLY_SECRET",
    },
  });
}

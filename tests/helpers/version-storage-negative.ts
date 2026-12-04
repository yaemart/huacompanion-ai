import assert from "node:assert/strict";
import type { Payload } from "payload";
import type pg from "pg";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { normalizeVersionRecord } from "../../src/lib/catalog-version-storage";
import { validateVersionDraft } from "../../src/lib/catalog-pricing";
import { versionDraft, versionRecord } from "./version-storage-fixtures";
import { databaseFingerprints } from "./database-fingerprints";
export async function versionStorageNegative(
  p: Payload,
  db: pg.Client,
  refs: { team: number; owner: number; capability: number },
) {
  const context = { versionStorageToken };
  const data = normalizeVersionRecord("price", {
    ...versionRecord(),
    owner: refs.owner,
    version: 10,
    definition: versionDraft("price", refs.team),
  });
  const row = await p.create({ collection: "catalog-price-versions", data, context, depth: 0 });
  const denied = async (run: () => Promise<unknown>, label = "negative", code?: string) => {
    const before = await databaseFingerprints(db);
    await assert.rejects(
      run,
      (e: unknown) => !code || (e as { code: string }).code === code,
      label,
    );
    assert.deepEqual(await databaseFingerprints(db), before);
  };
  for (const patch of [
    { definition: { ...data.definition, scopeRevision: "b".repeat(64) } },
    { definition: { ...data.definition, labor: {} } },
    { definition: { ...data.definition, validFrom: undefined } },
    { team: refs.team + 1000 },
    { currency: "USD" },
    { owner: { id: refs.owner } },
  ])
    await denied(
      () =>
        p.update({
          collection: "catalog-price-versions",
          id: row.id,
          data: { ...patch, revision: 2 },
          context,
        }),
      JSON.stringify(patch),
    );
  for (const assignment of [
    "definition=definition-'kind'",
    "definition=definition-'teamID'",
    "currency='USD'",
    "scope_revision='bad'",
    "version=11",
    "revision=1.5",
    "valid_from='infinity'",
    "valid_until=valid_from",
    "owner_id=2147483647",
  ])
    await denied(
      () =>
        db.query(
          `UPDATE catalog_price_versions SET ${assignment.startsWith("revision=") ? assignment : "revision=2," + assignment} WHERE id=$1`,
          [row.id],
        ),
      assignment,
      "23514",
    );
  for (const baseMinor of [null, 0]) {
    const canonical = versionDraft("price", refs.team);
    const { kind, scopeRevision, ...input } = canonical;
    void kind;
    void scopeRevision;
    const definition = validateVersionDraft("price", { ...input, baseMinor }, false);
    const saved = await p.create({
      collection: "catalog-price-versions",
      context,
      depth: 0,
      data: normalizeVersionRecord("price", {
        ...versionRecord(),
        owner: refs.owner,
        version: baseMinor === null ? 12 : 13,
        definition,
      }),
    });
    assert.equal((saved.definition as { baseMinor: unknown }).baseMinor, baseMinor);
  }
  const definition = {
    ...versionDraft("cost", refs.team, refs.owner, refs.capability),
    subjectType: null,
    subjectID: null,
    capabilityID: null,
    fulfillment: null,
    scenarioKey: null,
  };
  const unknown = normalizeVersionRecord("cost", {
    ...versionRecord("cost"),
    owner: refs.owner,
    version: 20,
    definition,
  });
  const saved = await p.create({
    collection: "catalog-cost-versions",
    context,
    depth: 0,
    data: unknown,
  });
  assert.equal(saved.scenarioKey, null);
  await denied(() => p.create({ collection: "catalog-cost-versions", context, data: unknown }));
  await denied(() => db.query("DELETE FROM provider_capabilities WHERE id=$1", [refs.capability]));
  console.log(
    "PASS storage strict canonical negatives, SQL projections, unknown vs zero and NULLS NOT DISTINCT",
  );
}

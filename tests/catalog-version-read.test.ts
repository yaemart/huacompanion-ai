import assert from "node:assert/strict";
import { test } from "node:test";
import { parseVersionRead, projectCatalogVersion } from "../src/lib/catalog-version-read.ts";
import { validateVersionDraft } from "../src/lib/catalog-pricing.ts";
import { normalizeVersionRecord } from "../src/lib/catalog-version-storage.ts";
import { versionRecord, versionDraft } from "./helpers/version-storage-fixtures.ts";
const query = { expectedActorID: 2, teamID: 1, kind: "price" };
test("maintenance query preserves explicit account/team and bounds independent pages", () => {
  assert.deepEqual(parseVersionRead(query), { ...query, page: 1, limit: 20 });
  assert.deepEqual(parseVersionRead({ ...query, kind: "cost", page: 100000, limit: 50 }), {
    ...query,
    kind: "cost",
    page: 100000,
    limit: 50,
  });
  for (const [key, values] of Object.entries({
    expectedActorID: [0, -1, "2", 2.1, 2147483648, null],
    teamID: [0, true, {}, "1"],
    kind: ["PRICE", "all", null],
    page: [0, 100001, "1", undefined],
    limit: [0, 51, "20", undefined],
  }))
    for (const value of values) assert.throws(() => parseVersionRead({ ...query, [key]: value }));
});
test("maintenance query cannot pass filters, cost switches or inherited identity", () => {
  for (const key of ["where", "sort", "q", "id", "target", "depth", "select", "includeCost"])
    assert.throws(() => parseVersionRead({ ...query, [key]: "secret" }));
  for (const value of [
    null,
    [],
    Object.create(query),
    new Date(),
    { ...query, [Symbol("hidden")]: 1 },
  ])
    assert.throws(() => parseVersionRead(value));
  assert.equal(parseVersionRead(Object.assign(Object.create(null), query)).teamID, 1);
});
test("price maintenance projection never spreads private roots and uses canonical historical IDs", () => {
  const row = {
    id: 7,
    ...normalizeVersionRecord("price", versionRecord()),
    costVersion: 99,
    privateCost: "COST-SECRET",
    actor: { email: "secret@example.invalid" },
  };
  const dto = projectCatalogVersion("price", row);
  assert.deepEqual(
    Object.keys(dto).sort(),
    [
      "creatorID",
      "definition",
      "id",
      "kind",
      "revision",
      "version",
      "state",
      "teamID",
      "reviewerID",
      "reviewedAt",
      "reviewReason",
      "retireReason",
    ].sort(),
  );
  assert.equal(dto.creatorID, 2);
  assert.equal(dto.id, 7);
  assert.equal(dto.reviewerID, null);
  assert.equal(dto.definition.kind, "price");
  assert.equal(JSON.stringify(dto).includes("COST-SECRET"), false);
  assert.equal(JSON.stringify(dto).includes("costVersion"), false);
  assert.equal(JSON.stringify(dto).includes("secret@example.invalid"), false);
  assert.equal("scenarioKey" in dto.definition, false);
});
test("cost maintenance preserves incomplete legacy data without resolving its unknown subject", () => {
  const definition = versionDraft("cost");
  assert.equal(definition.kind, "cost");
  const raw = { ...definition, subjectType: null, subjectID: 17, capabilityID: null };
  const { kind: unused, scenarioKey, ...input } = raw;
  void [unused, scenarioKey];
  const row = {
    id: 8,
    ...normalizeVersionRecord("cost", {
      ...versionRecord("cost"),
      definition: validateVersionDraft("cost", input, false),
    }),
  };
  const dto = projectCatalogVersion("cost", row);
  assert.equal(dto.definition.kind, "cost");
  if (dto.definition.kind !== "cost") throw Error("wrong kind");
  assert.equal(dto.definition.subjectType, null);
  assert.equal(dto.definition.subjectID, 17);
  assert.equal(dto.definition.scenarioKey, null);
  assert.equal(dto.definition.labor?.onsite.minutes, 1);
  dto.definition.labor!.onsite.minutes = 77;
  assert.equal(row.definition.kind, "cost");
  if (row.definition.kind === "cost") assert.equal(row.definition.labor?.onsite.minutes, 1);
});
test("selected corrupt metadata or noncanonical definitions fail instead of returning a partial DTO", () => {
  const row = { id: 7, ...normalizeVersionRecord("price", versionRecord()) };
  for (const data of [
    { id: "7" },
    { team: 2 },
    { scopeRevision: "0".repeat(64) },
    { revision: 0 },
    { owner: 0 },
    { definition: { ...row.definition, privateCost: 123 } },
    { validFrom: "2027-01-01T08:00:00.123+08:00" },
  ])
    assert.throws(() => projectCatalogVersion("price", { ...row, ...data }));
  assert.throws(() => projectCatalogVersion("cost", row));
});

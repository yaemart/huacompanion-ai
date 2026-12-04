import test from "node:test";
import assert from "node:assert/strict";
import { normalizeVersionRecord as normalize } from "../src/lib/catalog-version-storage.ts";
import { validateVersionDraft } from "../src/lib/catalog-pricing.ts";
import { versionRecord } from "./helpers/version-storage-fixtures.ts";

test("separate canonical price/cost persistence derives only its own projections", () => {
  const input = versionRecord();
  const saved = normalize("price", { ...input, irrelevant: "ignored" });
  assert.equal(saved.team, 1);
  assert.equal(saved.validFrom, "2027-01-01T00:00:00.123Z");
  assert.equal(saved.validUntil, "2027-02-01T00:00:00.456Z");
  assert.equal("scenarioKey" in saved, false);
  assert.equal("capability" in saved, false);
  assert.equal("irrelevant" in saved, false);
  assert.deepEqual(input, versionRecord());
  const cost = normalize("cost", versionRecord("cost"));
  assert.equal(cost.scenarioKey, "direct:staff:2:3");
  assert.equal(cost.staff, 2);
  assert.equal(cost.provider, null);
  assert.equal(cost.capability, 3);
  const supplier = normalize("cost", {
    ...versionRecord("cost"),
    definition: {
      ...cost.definition,
      fulfillment: "supplier",
      subjectType: "provider",
      subjectID: 7,
      scenarioKey: "supplier:provider:7:3",
    },
  });
  assert.equal(supplier.provider, 7);
  assert.equal(supplier.staff, null);
});

test("storage rejects missing, extra, undefined and forged derived definition fields", () => {
  for (const kind of ["price", "cost"] as const) {
    const record = versionRecord(kind);
    for (const key of Object.keys(record.definition)) {
      const definition = { ...record.definition } as Record<string, unknown>;
      delete definition[key];
      assert.throws(() => normalize(kind, { ...record, definition }), `missing ${kind}.${key}`);
      definition[key] = undefined;
      assert.throws(() => normalize(kind, { ...record, definition }));
    }
    for (const patch of [
      { extra: 1 },
      { kind: kind === "cost" ? "price" : "cost" },
      { scopeRevision: "b".repeat(64) },
      { teamID: "1" },
      { validFrom: "2027-01-01T08:00:00.123+08:00" },
    ]) {
      if (kind === "cost" && "scopeRevision" in patch) continue;
      assert.throws(() =>
        normalize(kind, { ...record, definition: { ...record.definition, ...patch } }),
      );
    }
  }
  const cost = versionRecord("cost");
  assert.throws(() =>
    normalize("cost", { ...cost, definition: { ...cost.definition, scenarioKey: "fake" } }),
  );
  const price = versionRecord();
  assert.throws(() =>
    normalize("price", { ...price, definition: { ...price.definition, labor: {} } }),
  );
});

test("unknown remains null and explicit zero is not unknown", () => {
  const row = versionRecord();
  const { kind, scopeRevision, ...raw } = row.definition as Extract<
    typeof row.definition,
    { kind: "price" }
  >;
  void kind;
  void scopeRevision;
  for (const baseMinor of [null, 0]) {
    const definition = validateVersionDraft("price", { ...raw, baseMinor }, false);
    const stored = normalize("price", { ...row, definition }).definition;
    assert.equal(stored.kind, "price");
    assert.equal(stored.kind === "price" && stored.baseMinor, baseMinor);
  }
  const cost = versionRecord("cost");
  const definition = {
    ...cost.definition,
    subjectType: null,
    subjectID: null,
    capabilityID: null,
    fulfillment: null,
    scenarioKey: null,
  };
  assert.equal(normalize("cost", { ...cost, definition }).scenarioKey, null);
});

test("native IDs, creation state and exact optimistic revisions are bounded", () => {
  for (const bad of [0, -1, 2147483648, "2", { id: 2 }])
    assert.throws(() => normalize("price", { ...versionRecord(), owner: bad }));
  for (const field of ["version", "revision"])
    for (const bad of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
      assert.throws(() => normalize("price", { ...versionRecord(), [field]: bad }));
  assert.throws(() => normalize("price", { ...versionRecord(), revision: 2 }));
  assert.throws(() => normalize("price", { ...versionRecord(), state: "effective" }));
  const before = normalize("price", versionRecord());
  assert.throws(() => normalize("price", { ...before, revision: 3 }, before));
  for (const patch of [{ owner: 3 }, { version: 2 }])
    assert.throws(() => normalize("price", { ...before, revision: 2, ...patch }, before));
});

test("review freezes definition, denies self approval and preserves original approval at retirement", () => {
  const first = normalize("price", versionRecord());
  const review = normalize("price", { ...first, state: "review", revision: 2 }, first);
  const approval = {
    ...review,
    state: "effective",
    revision: 3,
    reviewedBy: 4,
    reviewedAt: "2026-12-05T00:00:00.123Z",
    reviewReason: "Fictional approval",
  };
  assert.throws(() => normalize("price", { ...approval, reviewedBy: 2 }, review));
  assert.throws(() => normalize("price", { ...approval, reviewReason: null }, review));
  const effective = normalize("price", approval, review);
  assert.throws(() => normalize("price", { ...effective, revision: 4, state: "draft" }, effective));
  const retirement = {
    ...effective,
    state: "retired",
    revision: 4,
    retireReason: "Fictional retirement",
  };
  assert.throws(() => normalize("price", { ...retirement, reviewReason: "Changed" }, effective));
  const retired = normalize("price", retirement, effective);
  assert.throws(() => normalize("price", { ...retired, revision: 5 }, retired));
  assert.throws(() =>
    normalize("price", { ...approval, definition: { ...review.definition, baseMinor: 2 } }, review),
  );
  assert.throws(() =>
    normalize(
      "price",
      {
        ...first,
        state: "review",
        revision: 2,
        definition: { ...first.definition, taxNote: null },
      },
      first,
    ),
  );
});

test("draft changes require same identity and rejection returns an editable draft", () => {
  const before = normalize("price", versionRecord());
  const changed = normalize(
    "price",
    { ...before, revision: 2, definition: { ...before.definition, baseMinor: 0 } },
    before,
  );
  assert.equal(changed.definition.kind === "price" && changed.definition.baseMinor, 0);
  assert.throws(() =>
    normalize(
      "price",
      { ...before, revision: 2, definition: { ...before.definition, teamID: 2 } },
      before,
    ),
  );
  const review = normalize("price", { ...changed, state: "review", revision: 3 }, changed);
  assert.equal(
    normalize("price", { ...review, state: "draft", revision: 4 }, review).state,
    "draft",
  );
});

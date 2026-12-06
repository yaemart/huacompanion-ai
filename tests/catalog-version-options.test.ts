import assert from "node:assert/strict";
import test from "node:test";
import { versionDraft, versionRecord } from "./helpers/version-storage-fixtures.ts";
import { versionStorageProjection } from "../src/lib/catalog-version-storage.ts";
import { validateVersionDraft } from "../src/lib/catalog-pricing.ts";

const api = await import("../src/lib/catalog-version-options.ts").catch(() => null);

test("catalog version options exports the pure query contract", () => {
  assert.ok(api, "catalog-version-options module must exist");
  assert.equal(typeof api.parseCatalogVersionOptions, "function");
  assert.equal(typeof api.priceVersionCoversWindow, "function");
  assert.equal(typeof api.projectCatalogPriceOption, "function");
  assert.equal(typeof api.uniqueCatalogPriceOption, "function");
});

if (api) {
  const query = (overrides: Record<string, unknown> = {}) =>
    api.parseCatalogVersionOptions({
      expectedActorID: 2,
      teamID: 1,
      productKey: "sh-arrival-assistance",
      actionCode: "arrival-checklist",
      currency: "CNY",
      unit: "per-action",
      city: "shanghai",
      language: "en",
      startsAt: "2027-01-03T08:00:00+08:00",
      endsAt: "2027-01-04T08:00:00+08:00",
      ...overrides,
    });

  const price = (changes: Record<string, unknown> = {}) => {
    const rawDefinition = (changes.definition ?? versionDraft("price")) as Record<string, unknown>;
    const draft = Object.fromEntries(
      Object.entries(rawDefinition).filter(([key]) => !["kind", "scopeRevision"].includes(key)),
    );
    const definition = validateVersionDraft("price", draft, true);
    const topLevelChanges = Object.fromEntries(
      Object.entries(changes).filter(([key]) => key !== "definition"),
    );
    return {
      id: 8,
      ...versionRecord("price"),
      ...versionStorageProjection(definition),
      state: "effective",
      reviewedBy: 5,
      reviewedAt: "2026-12-20T00:00:00.000Z",
      reviewReason: "basis=FICTITIOUS-01",
      definition,
      ...topLevelChanges,
    };
  };

  test("parses exact request fields and normalizes instants", () => {
    const result = query();
    assert.deepEqual(result, {
      expectedActorID: 2,
      teamID: 1,
      productKey: "sh-arrival-assistance",
      actionCode: "arrival-checklist",
      currency: "CNY",
      unit: "per-action",
      city: "shanghai",
      language: "en",
      startsAt: "2027-01-03T00:00:00.000Z",
      endsAt: "2027-01-04T00:00:00.000Z",
    });
  });

  test("rejects unknown fields and product-action mismatches", () => {
    assert.throws(() => query({ includeCost: true }));
    assert.throws(() => query({ actionCode: "rental-handover" }));
  });

  test("rejects invalid actor, team, locale and service window", () => {
    for (const input of [
      { expectedActorID: 0 },
      { teamID: -1 },
      { city: "tokyo" },
      { language: "xx" },
      { startsAt: "2027-01-03T00:00:00" },
      { startsAt: "2027-02-30T00:00:00Z" },
      { startsAt: "2027-01-04T08:00:00+08:00" },
    ])
      assert.throws(() => query(input));
  });

  test("requires a complete effective price window and matching scope", () => {
    const request = query();
    const now = "2027-01-02T00:00:00.000Z";
    assert.equal(api.priceVersionCoversWindow(price(), request, now), true);
    assert.equal(api.priceVersionCoversWindow(price({ state: "draft" }), request, now), false);
    assert.equal(api.priceVersionCoversWindow(price({ team: 9 }), request, now), false);
    assert.equal(
      api.priceVersionCoversWindow(
        price({ definition: { ...versionDraft("price"), currency: "USD" } }),
        request,
        now,
      ),
      false,
    );
  });

  test("uses half-open price and request windows without historical fallback", () => {
    const request = query();
    const now = "2027-01-02T00:00:00.000Z";
    const atValidFrom = price({
      definition: {
        ...versionDraft("price"),
        validFrom: "2027-01-03T00:00:00.000Z",
        validUntil: "2027-01-05T00:00:00.000Z",
      },
    });
    assert.equal(api.priceVersionCoversWindow(atValidFrom, request, now), true);
    const endsAtValidUntil = price({
      definition: {
        ...versionDraft("price"),
        validFrom: "2027-01-02T00:00:00.000Z",
        validUntil: "2027-01-04T00:00:00.000Z",
      },
    });
    assert.equal(api.priceVersionCoversWindow(endsAtValidUntil, request, now), false);
    assert.equal(api.priceVersionCoversWindow(price(), request, "2027-01-03T00:00:00.001Z"), false);
  });

  test("rejects multiple matching prices instead of selecting arbitrarily", () => {
    const request = query();
    const now = "2027-01-02T00:00:00.000Z";
    assert.throws(() => api.uniqueCatalogPriceOption([price(), price({ id: 9 })], request, now));
    assert.equal(api.uniqueCatalogPriceOption([], request, now), null);
  });

  test("projects only approved internal price fields", () => {
    const row = price({
      definition: {
        ...versionDraft("price"),
        scopeSnapshot: {
          ...((versionDraft("price") as Record<string, unknown>).scopeSnapshot as Record<
            string,
            unknown
          >),
          included: "Fictional service scope",
        },
      },
      owner: 900,
      secretBasis: "PRIVATE_BASIS_SECRET",
      costID: 77,
    });
    const projected = api.projectCatalogPriceOption(row);
    assert.deepEqual(Object.keys(projected).sort(), [
      "actionCode",
      "baseMinor",
      "currency",
      "id",
      "priceConditions",
      "priceMode",
      "productKey",
      "scopeSnapshot",
      "taxNote",
      "unit",
      "validFrom",
      "validUntil",
      "version",
    ]);
    assert.equal(JSON.stringify(projected).includes("PRIVATE_BASIS_SECRET"), false);
    assert.equal("owner" in projected, false);
    assert.equal("team" in projected, false);
  });
}

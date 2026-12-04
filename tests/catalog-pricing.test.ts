import test from "node:test";
import assert from "node:assert/strict";
import {
  parseVersionCommand,
  serviceProductMap,
  validateVersionDraft,
} from "../src/lib/catalog-pricing.ts";
import { quoteAmounts } from "../src/lib/business.ts";
import { serviceSlugs } from "../src/lib/routes.ts";

const key = "12345678-1234-4234-8234-123456789ABC";
const phases = ["presale", "preparation", "travel-wait", "onsite", "aftercare"];
const expenseNames = ["supplier", "transport", "acquisition", "other"];
const scope = () => ({
  included: " Included ",
  excluded: "Excluded",
  materialsPolicyRef: "No originals",
  responseWindow: "By appointment",
  overage: "No overtime",
  deliverables: "Checklist",
});
const common = () => ({
  productKey: "sh-arrival-assistance",
  actionCode: "arrival-checklist",
  teamID: 1,
  currency: "CNY",
  unit: "per-action",
  validFrom: "2026-12-05T08:00:00+08:00",
  validUntil: "2026-12-06T00:00:00Z",
});
const price = () => ({
  ...common(),
  priceMode: "fixed",
  baseMinor: 10000,
  taxNote: "Explicit fictional tax treatment",
  priceConditions: null,
  scopeSnapshot: scope(),
});
const labor = () =>
  Object.fromEntries(phases.map((name) => [name, { minutes: 1, hourlyMinor: 10000 }]));
const expenses = () =>
  Object.fromEntries(
    expenseNames.map((name) => [name, { kind: "amount", minor: 0, reason: null }]),
  );
const cost = () => ({
  ...common(),
  scopeRevision: "a".repeat(64),
  fulfillment: "direct",
  subjectType: "staff",
  subjectID: 2,
  capabilityID: 3,
  labor: labor(),
  expenses: expenses(),
});
const create = (draft: unknown = price()) => ({
  kind: "price",
  action: "create-draft",
  operationKey: key,
  expectedRevision: 0,
  draft,
});

test("create draft keeps unknown values as null, without mutating its input", () => {
  const draft = {
    ...price(),
    baseMinor: null,
    validFrom: null,
    validUntil: null,
    scopeSnapshot: null,
  };
  const command = create(draft);
  const before = JSON.stringify(command);
  const parsed = parseVersionCommand(command);
  assert.equal(parsed.operationKey, "12345678-1234-4234-8234-123456789abc");
  assert.equal(parsed.expectedRevision, 0);
  assert.equal(parsed.draft?.kind, "price");
  assert.equal(parsed.draft?.kind === "price" && parsed.draft.baseMinor, null);
  assert.equal(JSON.stringify(command), before);
  assert.notEqual(parsed.draft, draft);
  assert.deepEqual(parseVersionCommand(command), parsed);
  assert.throws(() => validateVersionDraft("price", draft, true));
});

test("price fields cannot carry costs, supplied digests, scenario keys or server state", () => {
  for (const field of [
    "labor",
    "expenses",
    "scopeRevision",
    "scenarioKey",
    "state",
    "version",
    "actor",
  ]) {
    assert.throws(() => validateVersionDraft("price", { ...price(), [field]: "private" }, false));
  }
  assert.throws(() =>
    validateVersionDraft("price", { ...price(), scopeSnapshot: { ...scope(), cost: 1 } }, false),
  );
  assert.throws(() => parseVersionCommand({ ...create(), reviewedBy: 1 }));
});

test("only the mapped product actions are accepted; legacy routes remain valid", () => {
  const cases = [
    ["sh-arrival-assistance", "life-orientation", "arrival"],
    ["sh-driving-assistance", "driving-translation", "transport"],
    ["sh-car-rental-coordination", "rental-handover", "transport"],
  ];
  for (const [productKey, actionCode, category] of cases) {
    const parsed = validateVersionDraft("price", { ...price(), productKey, actionCode }, true);
    assert.equal(parsed.productKey, productKey);
    assert.ok(serviceSlugs.includes(category));
    assert.equal(serviceProductMap[parsed.productKey].category, category);
  }
  for (const change of [
    { productKey: "unknown" },
    { actionCode: "driving-materials" },
    { actionCode: ["arrival-checklist", "life-orientation"] },
    { actionCode: "arrival-checklist,life-orientation" },
    { currency: "JPY" },
    { unit: "package" },
  ])
    assert.throws(() => validateVersionDraft("price", { ...price(), ...change }, true));
});

test("explicit offsets normalize to UTC; invalid calendars and inverted windows are rejected", () => {
  const parsed = validateVersionDraft("price", price(), true);
  assert.equal(parsed.validFrom, "2026-12-05T00:00:00.000Z");
  assert.equal(parsed.validUntil, "2026-12-06T00:00:00.000Z");
  for (const validFrom of [
    "2026-02-29T00:00:00Z",
    "2026-12-05T08:00",
    "2026-13-01T00:00Z",
    "bad",
  ]) {
    assert.throws(() => validateVersionDraft("price", { ...price(), validFrom }, false));
  }
  for (const validUntil of ["2026-12-05T00:00Z", "2026-12-04T23:59:59Z"]) {
    assert.throws(() => validateVersionDraft("price", { ...price(), validUntil }, false));
  }
});

test("complete price requires all scope fields and from-price conditions", () => {
  assert.throws(() => validateVersionDraft("price", { ...price(), priceMode: "from" }, true));
  assert.equal(
    validateVersionDraft(
      "price",
      { ...price(), priceMode: "from", priceConditions: "Within scope" },
      true,
    ).priceConditions,
    "Within scope",
  );
  for (const field of Object.keys(scope())) {
    assert.throws(() =>
      validateVersionDraft(
        "price",
        { ...price(), scopeSnapshot: { ...scope(), [field]: null } },
        true,
      ),
    );
  }
  const parsed = validateVersionDraft("price", price(), true);
  assert.equal(parsed.scopeSnapshot?.included, "Included");
  assert.equal(
    parsed.scopeRevision,
    "9cf737f89eb4f925c35e74ca20c8f760530b4fcfb7ddcada0611347fe2a11f72",
  );
  assert.notEqual(parsed.scopeSnapshot, price().scopeSnapshot);
  const reordered = Object.fromEntries(Object.entries(scope()).reverse());
  assert.equal(
    validateVersionDraft("price", { ...price(), scopeSnapshot: reordered }, true).scopeRevision,
    parsed.scopeRevision,
  );
  assert.notEqual(
    validateVersionDraft(
      "price",
      { ...price(), scopeSnapshot: { ...scope(), excluded: "Changed" } },
      true,
    ).scopeRevision,
    parsed.scopeRevision,
  );
});

test("numeric and text bounds reject coercion, unsafe values and oversized fields", () => {
  for (const baseMinor of [-1, 0.01, 100000001, NaN, Infinity, "100", Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => validateVersionDraft("price", { ...price(), baseMinor }, false));
  }
  assert.equal(validateVersionDraft("price", { ...price(), baseMinor: 0 }, true).baseMinor, 0);
  for (const teamID of [0, -1, 1.1, "1", Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => validateVersionDraft("price", { ...price(), teamID }, false));
  }
  for (const taxNote of [" ", "x".repeat(4001), 1]) {
    assert.throws(() => validateVersionDraft("price", { ...price(), taxNote }, false));
  }
  for (const bad of [
    [],
    null,
    new Date(),
    Object.create({ productKey: "sh-arrival-assistance" }),
  ]) {
    assert.throws(() => validateVersionDraft("price", bad, false));
  }
});

test("cost scenario uses explicit staff/provider references and cannot be supplied by a caller", () => {
  const parsed = validateVersionDraft("cost", cost(), true);
  assert.equal(parsed.scenarioKey, "direct:staff:2:3");
  const supplier = { ...cost(), fulfillment: "supplier", subjectType: "provider", subjectID: 8 };
  assert.equal(validateVersionDraft("cost", supplier, true).scenarioKey, "supplier:provider:8:3");
  for (const change of [
    { fulfillment: "direct", subjectType: "provider" },
    { fulfillment: "supplier", subjectType: "staff" },
    { scopeRevision: "not-a-digest" },
    { subjectID: 0 },
    { capabilityID: "3" },
    { scenarioKey: "supplier:provider:99:99" },
    { baseMinor: 10000 },
  ])
    assert.throws(() => validateVersionDraft("cost", { ...cost(), ...change }, false));
  const incomplete = {
    ...cost(),
    subjectID: null,
    scopeRevision: null,
    labor: null,
    expenses: null,
  };
  assert.equal(validateVersionDraft("cost", incomplete, false).scenarioKey, null);
  assert.throws(() => validateVersionDraft("cost", incomplete, true));
});

test("nested cost records reject hidden currency, missing phases and invalid inclusions", () => {
  for (const change of [
    { labor: { presale: { minutes: 1, hourlyMinor: 100 } } },
    { labor: { ...labor(), onsite: { minutes: -1, hourlyMinor: 100 } } },
    { labor: { ...labor(), onsite: { minutes: 1, hourlyMinor: "100" } } },
    {
      expenses: {
        ...expenses(),
        supplier: { kind: "amount", minor: 1, reason: null, currency: "USD" },
      },
    },
    { expenses: { ...expenses(), other: { kind: "amount", minor: 1000000001, reason: null } } },
    { expenses: { ...expenses(), other: { kind: "not-applicable", minor: 0, reason: "None" } } },
    {
      expenses: {
        ...expenses(),
        other: { kind: "included-in-supplier", minor: null, reason: " " },
      },
    },
    {
      expenses: {
        ...expenses(),
        supplier: { kind: "unknown", minor: null, reason: null },
        other: { kind: "included-in-supplier", minor: null, reason: "Included" },
      },
    },
  ])
    assert.throws(() => validateVersionDraft("cost", { ...cost(), ...change }, false));
});

test("commands distinguish create, revise and review targets and require explicit reasons", () => {
  for (const action of ["submit", "approve", "reject", "retire"]) {
    const input = {
      kind: "cost",
      action,
      operationKey: key,
      expectedRevision: 2,
      target: 9,
      reason: "Reviewed",
    };
    assert.equal(parseVersionCommand(input).target, 9);
    if (action !== "submit") assert.throws(() => parseVersionCommand({ ...input, reason: " " }));
    assert.throws(() => parseVersionCommand({ ...input, draft: cost() }));
  }
  assert.equal(
    parseVersionCommand({ ...create(), action: "revise-draft", target: 9, expectedRevision: 2 })
      .target,
    9,
  );
  for (const change of [
    { action: "unknown" },
    { kind: "unknown" },
    { target: 9 },
    { expectedRevision: 1 },
    { operationKey: "bad" },
    { operationKey: key + "\nextra" },
    { draft: undefined },
  ])
    assert.throws(() => parseVersionCommand({ ...create(), ...change }));
});

test("legacy quote amount validation continues to own quantity, line count and aggregate bounds", () => {
  const line = { label: "Fictional", quantity: 1, unitMinor: 10000 };
  assert.equal(quoteAmounts([line]).totalMinor, 10000);
  for (const quantity of [0, 1.5, 10001])
    assert.throws(() => quoteAmounts([{ ...line, quantity }]));
  assert.throws(() => quoteAmounts(Array.from({ length: 31 }, () => line)));
  assert.throws(() => quoteAmounts([{ ...line, quantity: 10000, unitMinor: 100000000 }]));
});

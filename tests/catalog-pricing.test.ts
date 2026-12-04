import test from "node:test";
import assert from "node:assert/strict";
import {
  parseVersionCommand,
  serviceProductMap,
  validateVersionDraft,
  nextVersionState,
  versionUsable,
  versionIntervalsOverlap,
  estimateCatalogCost,
  type CostEstimateInput,
  type VersionState,
  type VersionCommand,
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

test("only the five reviewed state edges are valid and retired content cannot reopen", () => {
  const edges = [
    ["draft", "revise-draft", "draft"],
    ["draft", "submit", "review"],
    ["review", "approve", "effective"],
    ["review", "reject", "draft"],
    ["effective", "retire", "retired"],
  ] as const;
  for (const [state, action, wanted] of edges)
    assert.equal(nextVersionState(state, action), wanted);
  const states: VersionState[] = ["draft", "review", "effective", "retired"];
  const actions: VersionCommand["action"][] = [
    "create-draft",
    "revise-draft",
    "submit",
    "approve",
    "reject",
    "retire",
  ];
  for (const state of states)
    for (const action of actions) {
      if (!edges.some(([s, a]) => s === state && a === action)) {
        assert.throws(() => nextVersionState(state, action));
      }
    }
});

const window = { validFrom: "2026-12-05T00:00:00Z", validUntil: "2026-12-06T00:00:00Z" };
test("effective versions use explicit half-open timestamps and never the ambient clock", () => {
  const version = { ...window, state: "effective" as const };
  for (const [now, wanted] of [
    ["2026-12-04T23:59:59.999Z", false],
    ["2026-12-05T08:00:00+08:00", true],
    ["2026-12-05T23:59:59.999Z", true],
    ["2026-12-06T00:00:00Z", false],
    ["bad", false],
    ["2026-12-05T00:00", false],
  ] as const)
    assert.equal(versionUsable(version, now), wanted);
  for (const state of ["draft", "review", "retired"] as const) {
    assert.equal(versionUsable({ ...version, state }, window.validFrom), false);
  }
  assert.equal(
    versionUsable({ ...version, validUntil: window.validFrom }, window.validFrom),
    false,
  );
  assert.equal(versionUsable({ ...version, validFrom: null }, window.validFrom), false);
});

test("adjacent windows do not overlap; intersecting windows do and invalid windows reject", () => {
  assert.equal(
    versionIntervalsOverlap(window, {
      validFrom: window.validUntil,
      validUntil: "2026-12-07T00:00Z",
    }),
    false,
  );
  assert.equal(
    versionIntervalsOverlap(window, {
      validFrom: "2026-12-05T12:00Z",
      validUntil: "2026-12-07T00:00Z",
    }),
    true,
  );
  assert.equal(versionIntervalsOverlap(window, window), true);
  assert.throws(() => versionIntervalsOverlap(window, { ...window, validUntil: window.validFrom }));
});

const estimate = (value: unknown) => estimateCatalogCost(value as CostEstimateInput);
const estimateInput = () => ({ currency: "CNY", labor: labor(), expenses: expenses() });
test("all five labor phases round upward independently and the input stays unchanged", () => {
  const input = estimateInput();
  const before = JSON.stringify(input);
  assert.deepEqual(estimate(input), { currency: "CNY", totalMinor: 835, missing: [] });
  const twoMinutes = Object.fromEntries(
    phases.map((p) => [p, { minutes: p === "onsite" ? 2 : 0, hourlyMinor: 10000 }]),
  );
  assert.equal(estimate({ ...input, labor: twoMinutes }).totalMinor, 334);
  const paidExpenses = {
    ...expenses(),
    supplier: { kind: "amount", minor: 1000, reason: null },
    transport: { kind: "amount", minor: 200, reason: null },
    acquisition: { kind: "amount", minor: 300, reason: null },
    other: { kind: "amount", minor: 5, reason: null },
  };
  assert.equal(estimate({ ...input, expenses: paidExpenses }).totalMinor, 2340);
  assert.equal(JSON.stringify(input), before);
});

test("one unknown component is not zero and omitted cost sections enumerate all missing fields", () => {
  const input = {
    ...estimateInput(),
    labor: { ...labor(), presale: { minutes: null, hourlyMinor: 0 } },
  };
  assert.deepEqual(estimate(input), {
    currency: "CNY",
    totalMinor: null,
    missing: ["labor.presale.minutes"],
  });
  assert.deepEqual(estimate({ currency: "CNY", labor: null, expenses: null }), {
    currency: "CNY",
    totalMinor: null,
    missing: [
      "labor.presale.minutes",
      "labor.presale.hourlyMinor",
      "labor.preparation.minutes",
      "labor.preparation.hourlyMinor",
      "labor.travel-wait.minutes",
      "labor.travel-wait.hourlyMinor",
      "labor.onsite.minutes",
      "labor.onsite.hourlyMinor",
      "labor.aftercare.minutes",
      "labor.aftercare.hourlyMinor",
      "expenses.supplier",
      "expenses.transport",
      "expenses.acquisition",
      "expenses.other",
    ],
  });
  const unknown = { ...expenses(), other: { kind: "unknown", minor: null, reason: null } };
  assert.deepEqual(estimate({ ...estimateInput(), expenses: unknown }).missing, ["expenses.other"]);
});

test("supplier-inclusive fees are not charged twice and reasoned non-applicable differs from missing", () => {
  const included = {
    ...expenses(),
    supplier: { kind: "amount", minor: 1000, reason: null },
    transport: {
      kind: "included-in-supplier",
      minor: null,
      reason: "Supplier includes vehicle cost",
    },
  };
  assert.equal(estimate({ ...estimateInput(), expenses: included }).totalMinor, 1835);
  const zeroLabor = Object.fromEntries(phases.map((p) => [p, { minutes: 0, hourlyMinor: 0 }]));
  const notApplicable = Object.fromEntries(
    expenseNames.map((p) => [
      p,
      { kind: "not-applicable", minor: null, reason: "Explicitly not needed" },
    ]),
  );
  assert.deepEqual(estimate({ currency: "CNY", labor: zeroLabor, expenses: notApplicable }), {
    currency: "CNY",
    totalMinor: 0,
    missing: [],
  });
});

test("unsafe operands, cross-currency injection and aggregate overflow are rejected", () => {
  const zeroLabor = Object.fromEntries(phases.map((p) => [p, { minutes: 0, hourlyMinor: 0 }]));
  const maximum = { ...expenses(), supplier: { kind: "amount", minor: 1000000000, reason: null } };
  assert.equal(
    estimate({ currency: "USD", labor: zeroLabor, expenses: maximum }).totalMinor,
    1000000000,
  );
  for (const input of [
    {
      ...estimateInput(),
      labor: { ...labor(), onsite: { minutes: Number.MAX_SAFE_INTEGER, hourlyMinor: 2 } },
    },
    {
      ...estimateInput(),
      labor: { ...labor(), onsite: { minutes: 100000, hourlyMinor: 100000000 } },
    },
    {
      ...estimateInput(),
      expenses: { ...maximum, other: { kind: "amount", minor: 1, reason: null } },
    },
    {
      currency: "CNY",
      labor: null,
      expenses: { ...maximum, other: { kind: "amount", minor: 1, reason: null } },
    },
    { ...estimateInput(), currency: "JPY" },
    {
      ...estimateInput(),
      expenses: {
        ...expenses(),
        other: { kind: "amount", minor: 1, reason: null, currency: "USD" },
      },
    },
  ])
    assert.throws(() => estimate(input));
  assert.throws(() => validateVersionDraft("cost", { ...cost(), expenses: maximum }, true));
});

test("sub-millisecond precision cannot enable early use", () => {
  const start = "2026-12-05T12:00:00.999900Z";
  const earlier = "2026-12-05T12:00:00.999100Z";
  assert.equal(versionUsable({ ...window, state: "effective", validFrom: start }, earlier), false);
});
test("sub-millisecond precision cannot hide overlapping windows", () => {
  const start = "2026-12-05T12:00:00.999900Z";
  const earlier = "2026-12-05T12:00:00.999100Z";
  assert.throws(() =>
    versionIntervalsOverlap(
      { validFrom: window.validFrom, validUntil: start },
      { validFrom: earlier, validUntil: window.validUntil },
    ),
  );
});
test("normalization rejects lossy fractions but accepts lossless zero padding", () => {
  assert.throws(() =>
    validateVersionDraft("price", { ...price(), validFrom: "2026-12-05T12:00:00.999900Z" }, false),
  );
  const exact = "2026-12-05T12:00:00.999000Z";
  assert.equal(
    validateVersionDraft("price", { ...price(), validFrom: exact }, true).validFrom,
    "2026-12-05T12:00:00.999Z",
  );
  assert.equal(versionUsable({ ...window, state: "effective", validFrom: exact }, exact), true);
});

for (const action of ["create-draft", "revise-draft"])
  test(`${action} rejects known over-limit cost even with missing components`, () => {
    const oversized = {
      ...cost(),
      labor: null,
      expenses: {
        ...expenses(),
        supplier: { kind: "amount", minor: 1000000000, reason: null },
        other: { kind: "amount", minor: 1, reason: null },
      },
    };
    const input = {
      kind: "cost",
      action,
      operationKey: key,
      expectedRevision: action === "create-draft" ? 0 : 1,
      draft: oversized,
    };
    const command = action === "revise-draft" ? { ...input, target: 9 } : input;
    assert.throws(() => parseVersionCommand(command));
    const incomplete = { ...cost(), labor: null };
    assert.equal(
      parseVersionCommand({
        kind: "cost",
        action: "create-draft",
        operationKey: key,
        expectedRevision: 0,
        draft: incomplete,
      }).draft?.kind,
      "cost",
    );
  });

import assert from "node:assert/strict";
import test from "node:test";
import { estimateCatalogCost } from "../src/lib/catalog-pricing.ts";
import {
  parseQuoteV3StaffCommand,
  parseQuoteV3Confirm,
  requiredQuoteV3ReviewSets,
  confirmsQuoteV3ReviewSets,
  quoteV3PrivateDigest,
  validateQuoteV3PrivateBundle,
} from "../src/lib/quote-v3-protocol.ts";
import {
  staffQuoteV3Fixture,
  customerQuoteV3Fixture,
  privateQuoteV3Fixture,
  createQuoteV3Fixture,
  protocolNow,
  protocolKey,
} from "./helpers/quote-v3-protocol-fixture.ts";
import { quoteContractFingerprintV3, projectQuoteV3Public } from "../src/lib/quote-v3-contract.ts";
import {
  quoteConfirmDraft,
  restoreQuoteConfirmDraft,
} from "../src/components/customer/quote-confirm-draft.ts";

const emptySets = () => ({
  responsibility: [] as string[],
  priceAdjustment: [] as string[],
  collection: [] as string[],
  unknownCost: [] as string[],
});
const expectedSets = () => ({
  responsibility: [protocolKey],
  priceAdjustment: [protocolKey],
  collection: [] as string[],
  unknownCost: [protocolKey],
});
const reviewed = () => ({
  ...staffQuoteV3Fixture(),
  action: "review",
  decision: "approved",
  reason: "Fictional review basis",
  selfReview: false,
  confirmations: expectedSets(),
});

test("staff protocol delegates new quote intent to B01 without introducing trusted snapshots", () => {
  const raw = createQuoteV3Fixture();
  const before = JSON.stringify(raw);
  const parsed = parseQuoteV3StaffCommand(raw, protocolNow);
  assert.equal(parsed.action, "quote");
  if (parsed.action !== "quote") assert.fail();
  assert.equal(parsed.quote.expiresAt, "2026-12-10T00:00:00.000Z");
  assert.equal(parsed.quote.lines[0].priceID, 31);
  assert.equal(Object.hasOwn(parsed.quote, "totalMinor"), false);
  assert.equal(JSON.stringify(raw), before);
  Object.assign(raw.quote, { contractFingerprint: "untrusted" });
  assert.throws(() => parseQuoteV3StaffCommand(raw, protocolNow));
});

test("staff non-create actions have exact action-specific fields and canonical targets", () => {
  for (const action of ["submit-review", "send"]) {
    const raw = { ...staffQuoteV3Fixture(), action, operationKey: protocolKey.toUpperCase() };
    const parsed = parseQuoteV3StaffCommand(raw, protocolNow);
    assert.deepEqual(parsed, { ...raw, operationKey: protocolKey });
    assert.throws(() => parseQuoteV3StaffCommand({ ...raw, reason: "extra" }, protocolNow));
  }
  assert.equal(
    parseQuoteV3StaffCommand(
      { ...staffQuoteV3Fixture(), action: "withdraw", reason: " Withdraw fictional quote " },
      protocolNow,
    ).action,
    "withdraw",
  );
  const parsed = parseQuoteV3StaffCommand(reviewed(), protocolNow);
  assert.equal(parsed.action, "review");
  if (parsed.action !== "review") assert.fail();
  assert.equal(parsed.selfReview, false);
  assert.deepEqual(parsed.confirmations, expectedSets());
  assert.equal(
    parseQuoteV3StaffCommand(
      { ...reviewed(), decision: "rejected", confirmations: emptySets() },
      protocolNow,
    ).action,
    "review",
  );
});

test("stage intent permits only discovery/quoting/paused/cancelled and has no quote target", () => {
  const { quote, expectedQuoteUpdatedAt, ...identity } = staffQuoteV3Fixture();
  assert.equal(quote, 51);
  assert.equal(expectedQuoteUpdatedAt, "2026-12-08T00:00:00.000Z");
  for (const stage of ["discovery", "quoting", "paused", "cancelled"]) {
    assert.equal(
      parseQuoteV3StaffCommand(
        { ...identity, action: "stage", stage, reason: "Fictional stage basis" },
        protocolNow,
      ).action,
      "stage",
    );
  }
  for (const stage of ["received", "scheduled", "in-service", "completed", "accepted"]) {
    assert.throws(() =>
      parseQuoteV3StaffCommand(
        { ...identity, action: "stage", stage, reason: "Fictional basis" },
        protocolNow,
      ),
    );
  }
  assert.throws(() =>
    parseQuoteV3StaffCommand(
      { ...identity, action: "stage", stage: "paused", reason: "Fictional basis", quote: 51 },
      protocolNow,
    ),
  );
});

test("staff protocol rejects coercion, hidden properties and authority or private proof injection", () => {
  for (const extra of [
    { isAdmin: true },
    { teamID: 21 },
    { privateProof: "forged" },
    { costVersion: 1 },
    { source: {} },
  ]) {
    assert.throws(() =>
      parseQuoteV3StaffCommand({ ...staffQuoteV3Fixture(), ...extra }, protocolNow),
    );
  }
  for (const change of [
    { expectedActorID: 0 },
    { caseID: "17" },
    { quote: 2147483648 },
    { expectedCaseRevision: 0 },
    { action: "arrange" },
    { operationKey: "bad" },
    { expectedQuoteUpdatedAt: "2026-12-08T00:00:00Z" },
  ]) {
    assert.throws(() =>
      parseQuoteV3StaffCommand({ ...staffQuoteV3Fixture(), ...change }, protocolNow),
    );
  }
  for (const change of [
    { selfReview: "true" },
    { reason: "\u3164" },
    { reason: "x".repeat(2001) },
    { decision: "approve" },
    { confirmations: {} },
  ]) {
    assert.throws(() => parseQuoteV3StaffCommand({ ...reviewed(), ...change }, protocolNow));
  }
  let invoked = 0;
  const raw = reviewed();
  Object.defineProperty(raw, "action", {
    enumerable: true,
    get() {
      invoked++;
      return "review";
    },
  });
  assert.throws(() => parseQuoteV3StaffCommand(raw, protocolNow));
  assert.equal(invoked, 0);
});

test("customer protocol has a fixed seven-field canonical body and explicit legacy eighth field", () => {
  const raw = customerQuoteV3Fixture();
  const parsed = parseQuoteV3Confirm({ ...raw, key: protocolKey.toUpperCase() });
  assert.equal(
    JSON.stringify(parsed),
    '{"action":"confirm","quote":51,"key":"12345678-1234-4234-8234-123456789abc",' +
      '"expectedCustomerID":4,"expectedQuoteUpdatedAt":"2026-12-08T00:00:00.000Z",' +
      '"expectedQuoteFingerprint":"69ff46a6b2c3489969748ffc359afe342ed976e62e3e5a32529ee06de739dc65","confirmationVersion":2}',
  );
  const legacy = parseQuoteV3Confirm({ ...raw, confirmationTrack: "legacy" });
  assert.equal(Object.keys(legacy).length, 8);
  assert.equal(
    JSON.stringify(legacy),
    JSON.stringify(parsed).slice(0, -1) + ',"confirmationTrack":"legacy"}',
  );
  assert.equal(Object.keys(parsed).length, 7);
});

test("customer new protocol never upgrades old 3/5/6-field requests or accepts extra fields", () => {
  const full = customerQuoteV3Fixture();
  const { confirmationVersion, expectedQuoteFingerprint, ...old } = full;
  assert.equal(confirmationVersion, 2);
  assert.equal(expectedQuoteFingerprint.length, 64);
  for (const raw of [
    { action: "confirm", quote: 51, key: protocolKey },
    old,
    { ...old, confirmationTrack: "legacy" },
  ]) {
    assert.throws(() => parseQuoteV3Confirm(raw));
  }
  for (const change of [
    { confirmationVersion: 1 },
    { confirmationVersion: "2" },
    { confirmationTrack: "v1" },
    { expectedQuoteUpdatedAt: "2026-12-08T08:00:00+08:00" },
    { expectedQuoteFingerprint: "A".repeat(64) },
    { expectedCustomerID: 0 },
    { unitMinor: 0 },
    { protocol: "quote-v3" },
  ]) {
    assert.throws(() => parseQuoteV3Confirm({ ...full, ...change }));
  }
});

test("old customer v1 and legacy confirmation body bytes and storage restoration remain unchanged", () => {
  const target = {
    customerID: 4,
    caseID: 17,
    quoteID: 51,
    expectedQuoteUpdatedAt: "2026-12-08T00:00:00.000Z",
  };
  const old = quoteConfirmDraft(target, protocolKey);
  assert.equal(
    old.body,
    '{"action":"confirm","quote":51,"key":"12345678-1234-4234-8234-123456789abc","expectedCustomerID":4,"expectedQuoteUpdatedAt":"2026-12-08T00:00:00.000Z"}',
  );
  const legacy = quoteConfirmDraft({ ...target, track: "legacy" }, protocolKey);
  assert.equal(
    legacy.body,
    '{"action":"confirm","quote":51,"key":"12345678-1234-4234-8234-123456789abc","expectedCustomerID":4,"expectedQuoteUpdatedAt":"2026-12-08T00:00:00.000Z","confirmationTrack":"legacy"}',
  );
  assert.equal(restoreQuoteConfirmDraft(JSON.stringify(old))?.body, old.body);
  assert.equal(restoreQuoteConfirmDraft(JSON.stringify(legacy))?.body, legacy.body);
});

test("review sets come from the actual frozen/private bundle and must match exactly", () => {
  const bundle = privateQuoteV3Fixture();
  assert.deepEqual(requiredQuoteV3ReviewSets(bundle), expectedSets());
  assert.equal(confirmsQuoteV3ReviewSets(expectedSets(), expectedSets()), true);
  for (const change of [
    { unknownCost: [] },
    { responsibility: [protocolKey, protocolKey] },
    { collection: [protocolKey] },
    { extra: [] },
    { priceAdjustment: ["bad"] },
  ]) {
    assert.equal(
      confirmsQuoteV3ReviewSets({ ...expectedSets(), ...change }, expectedSets()),
      false,
    );
  }
  const sparse = expectedSets();
  sparse.responsibility = new Array(1);
  assert.equal(confirmsQuoteV3ReviewSets(sparse, expectedSets()), false);
});

test("set order and private row query order normalize without changing the contract or intent", () => {
  const bundle = privateQuoteV3Fixture();
  const second = "22345678-1234-4234-8234-123456789abc";
  bundle.quote.lines.push({ ...structuredClone(bundle.quote.lines[0]), lineId: second });
  bundle.quote.totalMinor = 40000;
  bundle.quote.contractFingerprint = quoteContractFingerprintV3(bundle.quote);
  bundle.lines.push({ ...structuredClone(bundle.lines[0]), lineId: second });
  const original = quoteV3PrivateDigest(bundle);
  bundle.lines.reverse();
  assert.equal(quoteV3PrivateDigest(bundle), original);
  const required = requiredQuoteV3ReviewSets(bundle);
  assert.equal(
    confirmsQuoteV3ReviewSets(
      { ...required, responsibility: [...required.responsibility].reverse() },
      required,
    ),
    true,
  );
});

test("unknown cost is explicit null while a selected complete zero-cost row is known", () => {
  const bundle = privateQuoteV3Fixture();
  const normalized = validateQuoteV3PrivateBundle(bundle);
  assert.equal(normalized.lines[0].cost.unitCostMinor, null);
  Object.assign(bundle.lines[0].cost, {
    completeness: "complete",
    costVersion: 61,
    definitionDigest: "c".repeat(64),
    scenarioKey: "direct:staff:11:41",
    unitCostMinor: 0,
    lineCostMinor: 0,
    missing: [],
  });
  assert.deepEqual(requiredQuoteV3ReviewSets(bundle), { ...expectedSets(), unknownCost: [] });
  assert.equal(validateQuoteV3PrivateBundle(bundle).lines[0].cost.unitCostMinor, 0);
  const bad = privateQuoteV3Fixture();
  bad.lines[0].cost.unitCostMinor = 0;
  assert.throws(() => validateQuoteV3PrivateBundle(bad));
});

test("private validation rejects partial/null coercion, scope/scenario drift and bad source bindings", () => {
  for (const change of [
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.lines = [];
    },
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.lines[0].lineId = "22345678-1234-4234-8234-123456789abc";
    },
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.lines.push(structuredClone(b.lines[0]));
    },
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.lines[0].cost.missing = [];
    },
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.lines[0].cost.currency = "USD";
    },
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.lines[0].cost.unit = "per-hour";
    },
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.lines[0].cost.scopeRevision = "a".repeat(64);
    },
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.lines[0].reference.priceVersion++;
    },
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.lines[0].reference.responsibilitySources.execution.id++;
    },
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.lines[0].reference.adjustmentReason = null;
    },
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.lines[0].reference.collectionReason = "Unexpected collection";
    },
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.lines[0].reference.priceID = 0;
    },
  ]) {
    const bundle = privateQuoteV3Fixture();
    change(bundle);
    assert.throws(() => quoteV3PrivateDigest(bundle));
  }
  const complete = privateQuoteV3Fixture();
  Object.assign(complete.lines[0].cost, {
    completeness: "complete",
    costVersion: 61,
    definitionDigest: "c".repeat(64),
    scenarioKey: "direct:staff:11:41",
    unitCostMinor: 100,
    lineCostMinor: 200,
    missing: [],
  });
  assert.equal(validateQuoteV3PrivateBundle(complete).lines[0].cost.lineCostMinor, 200);
  for (const change of [
    { lineCostMinor: 201 },
    { scenarioKey: "direct:staff:12:41" },
    { costVersion: null },
    { definitionDigest: null },
    { missing: ["not-selected"] },
    { unitCostMinor: 1000000001 },
  ]) {
    assert.throws(() =>
      quoteV3PrivateDigest({
        ...complete,
        lines: [{ ...complete.lines[0], cost: { ...complete.lines[0].cost, ...change } }],
      }),
    );
  }
});

test("private reasons, sources and team change only the private-domain digest", () => {
  const bundle = privateQuoteV3Fixture();
  const original = quoteV3PrivateDigest(bundle);
  assert.equal(original, "dee2e1d3e3e65cb551e89ab6a10a0f4e17e9d692610c8754ca83ef4e2b564128");
  assert.notEqual(original, bundle.quote.contractFingerprint);
  for (const change of [
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.lines[0].reference.adjustmentReason = "PRIVATE_OTHER_BASIS";
    },
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.lines[0].reference.capabilityDefinitionDigest = "d".repeat(64);
    },
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.lines[0].reference.responsibilitySources.aftercare.basisRef = "PRIVATE_OTHER_SOURCE";
    },
    (b: ReturnType<typeof privateQuoteV3Fixture>) => {
      b.teamID = 22;
    },
  ]) {
    const changed = privateQuoteV3Fixture();
    change(changed);
    assert.notEqual(quoteV3PrivateDigest(changed), original);
    assert.equal(quoteContractFingerprintV3(changed.quote), bundle.quote.contractFingerprint);
    assert.equal(JSON.stringify(projectQuoteV3Public(changed.quote)).includes("PRIVATE_"), false);
  }
});

test("private parsing returns fresh values and rejects getters or hidden fields without leaking reasons", () => {
  const bundle = privateQuoteV3Fixture();
  const normalized = validateQuoteV3PrivateBundle(bundle);
  bundle.lines[0].reference.adjustmentReason = "Changed after parsing";
  assert.equal(normalized.lines[0].reference.adjustmentReason, "PRIVATE agreed fee basis");
  let invoked = 0;
  const bad = privateQuoteV3Fixture();
  Object.defineProperty(bad.lines[0].reference, "subjectID", {
    enumerable: true,
    get() {
      invoked++;
      return 11;
    },
  });
  assert.throws(() => quoteV3PrivateDigest(bad));
  assert.equal(invoked, 0);
  const extra = privateQuoteV3Fixture();
  Object.assign(extra.lines[0].cost, { privateUnvalidatedDefinition: "PRIVATE_MARKER" });
  assert.throws(
    () => quoteV3PrivateDigest(extra),
    (error: unknown) => error instanceof Error && !error.message.includes("PRIVATE_MARKER"),
  );
});

test("collection binds a verified-provider source independently of the six responsibility roles", () => {
  const bundle = privateQuoteV3Fixture();
  const row = bundle.quote.lines[0];
  row.paymentArrangement.kind = "hua-collects-for-third-party";
  row.paymentArrangement.collection = {
    beneficiary: {
      kind: "provider",
      name: "Fictional beneficiary",
      duty: "Receive provider payment",
    },
    customerNote: "Collected for this provider",
  };
  bundle.quote.contractFingerprint = quoteContractFingerprintV3(bundle.quote);
  bundle.lines[0].reference.collectionReason = "PRIVATE collection basis";
  Object.assign(bundle.lines[0].reference, {
    collectionBeneficiary: { kind: "provider", id: 12, basisRef: "fictional-beneficiary-contract" },
  });
  assert.doesNotThrow(() => validateQuoteV3PrivateBundle(bundle));
  assert.deepEqual(requiredQuoteV3ReviewSets(bundle).collection, [protocolKey]);
  const original = quoteV3PrivateDigest(bundle);
  Object.assign(bundle.lines[0].reference, {
    collectionBeneficiary: { kind: "provider", id: 13, basisRef: "fictional-other-contract" },
  });
  assert.notEqual(quoteV3PrivateDigest(bundle), original);
  Object.assign(bundle.lines[0].reference, { collectionBeneficiary: null });
  assert.throws(() => validateQuoteV3PrivateBundle(bundle));
});

test("unknown cost accepts exact missing codes produced by the catalog estimator", () => {
  const estimate = estimateCatalogCost({ currency: "CNY", labor: null, expenses: null });
  assert.equal(estimate.totalMinor, null);
  assert.ok(estimate.missing.includes("labor.presale.hourlyMinor"));
  const bundle = privateQuoteV3Fixture();
  bundle.lines[0].cost.missing = estimate.missing;
  const parsed = validateQuoteV3PrivateBundle(bundle);
  assert.deepEqual(parsed.lines[0].cost.missing, [...estimate.missing].sort());
  assert.deepEqual(validateQuoteV3PrivateBundle(JSON.parse(JSON.stringify(parsed))), parsed);
  assert.deepEqual(requiredQuoteV3ReviewSets(bundle).unknownCost, [protocolKey]);
});

test("known cost sums enforce the quote cap even when another line has unknown cost", () => {
  function pricedBundle(unitCostMinor: number, withUnknown = false) {
    const bundle = privateQuoteV3Fixture();
    const count = withUnknown ? 3 : 2;
    const firstPublic = bundle.quote.lines[0];
    const firstPrivate = bundle.lines[0];
    bundle.quote.lines = Array.from({ length: count }, (_, index) => ({
      ...structuredClone(firstPublic),
      lineId: `${index + 1}2345678-1234-4234-8234-123456789abc`,
    }));
    bundle.quote.totalMinor = 20000 * count;
    bundle.quote.contractFingerprint = quoteContractFingerprintV3(bundle.quote);
    bundle.lines = bundle.quote.lines.map((line, index) => {
      const row = { ...structuredClone(firstPrivate), lineId: line.lineId };
      if (index < 2)
        Object.assign(row.cost, {
          completeness: "complete",
          costVersion: 61,
          definitionDigest: "c".repeat(64),
          scenarioKey: "direct:staff:11:41",
          unitCostMinor,
          lineCostMinor: unitCostMinor * line.quantity,
          missing: [],
        });
      return row;
    });
    return bundle;
  }
  for (const withUnknown of [false, true]) {
    const atCap = pricedBundle(250000000, withUnknown);
    assert.equal(validateQuoteV3PrivateBundle(atCap).lines.length, withUnknown ? 3 : 2);
    assert.equal(quoteV3PrivateDigest(atCap).length, 64);
    const aboveCap = pricedBundle(300000000, withUnknown);
    assert.throws(() => validateQuoteV3PrivateBundle(aboveCap));
    assert.throws(() => requiredQuoteV3ReviewSets(aboveCap));
    assert.throws(() => quoteV3PrivateDigest(aboveCap));
  }
});

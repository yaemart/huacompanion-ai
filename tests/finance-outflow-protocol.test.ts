import assert from "node:assert/strict";
import test from "node:test";
import {
  parseOutflow,
  parseOutflowReceipt,
  safeOutflowReceipt,
} from "../src/lib/finance/outflow-protocol.ts";
import { parseFinance, parseCustomerFunds, parseSafeReceipt } from "../src/lib/finance/protocol.ts";
import {
  digestCommand,
  digestReceipt,
  digestOutflow,
  digestOutflowReceipt,
} from "../src/lib/finance/digest.ts";

const operationKey = "12345678-1234-4234-8234-123456789abc";
const a = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const b = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const c = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const sha = "a".repeat(64);
const other = "b".repeat(64);
const evidence = { source: "channel", reference: a, contentDigest: sha };
const protocol = "finance-outflow-v1";
const fresh = { objectID: null, expectedRevision: 0 };
const existing = { objectID: 51, expectedRevision: 2 };
const scope = { caseID: 17, expectedCaseRevision: 3 };
const common = {
  protocol,
  operationKey,
  ...scope,
  termsVersion: 3,
  termsDigest: sha,
  effectiveFingerprint: other,
};
const staff = { ...common, expectedActorID: 4 };
const customer = { ...common, expectedCustomerID: 4 };
const expiresAt = "2026-12-26T08:00:00.000Z";
const amount = { currency: "CNY", amountMinor: 100 };
const source = {
  kind: "installment",
  ...amount,
  paymentKey: a,
  allocationKey: b,
  allocationRevision: 2,
  balanceRevision: 1,
  lineId: a,
  sourceVersion: 1,
  lineRevision: 2,
  itemKey: b,
  itemRevision: 1,
  installmentID: c,
  installmentRevision: 3,
  destinationRef: c,
};
const aftercare = {
  aftercareKey: a,
  aftercareRevision: 1,
  basisDigest: sha,
  refundTermsVersion: 3,
};
const request = { ...aftercare, entries: [source], reason: "partial service" };
const proposal = { ...aftercare, entries: [source], planVersion: 1, expiresAt };
const plan = { ...proposal, planDigest: other };
const agree = { ...customer, ...existing, action: "agree-refund", ...plan, agree: true };
const approve = { ...staff, ...existing, action: "approve-refund", ...plan, consentDigest: sha };
const service = {
  kind: "service",
  segmentKey: a,
  itemKey: b,
  itemRevision: 2,
  acceptanceDigest: other,
};
const payable = {
  ...amount,
  beneficiaryRef: a,
  contractVersion: 2,
  basisDigest: sha,
  basis: service,
  dueAt: expiresAt,
};
const settlementPart = { ...amount, payableID: 51, payableRevision: 3, allocationRevision: 2 };
const settlement = { beneficiaryRef: a, destinationRef: b, entries: [settlementPart], expiresAt };
const hold = {
  kind: "refund",
  approvalID: 1,
  holdKey: c,
  holdRevision: 3,
  destinationRef: a,
  ...amount,
  paymentKey: a,
  allocationKey: b,
  allocationRevision: 2,
};
const attempt = { ...staff, ...existing, hold, attemptKey: b };
const channel = {
  channel: "bank",
  merchantAccountID: 4,
  reference: " Trade-123 ",
  occurredAt: "2026-12-23T10:30:00+08:00",
  evidence,
  ...amount,
};
const verify = { ...attempt, action: "verify-outflow", recordDigest: other, ...channel };
const reverse = {
  originalEventID: 7,
  impactDigest: sha,
  sourceKey: b,
  ...amount,
  reason: "correction",
  evidence,
};
const refundReceipt = {
  protocol,
  action: "agree-refund",
  operationKey,
  objectID: 51,
  revision: 3,
  resultCode: "recorded",
};

const intents = [
  { action: "request-refund", ...customer, ...fresh, ...request },
  { action: "request-refund-for-case", ...staff, ...fresh, ...request },
  { action: "propose-refund", ...staff, ...existing, ...proposal },
  agree,
  approve,
  { action: "reject-refund", ...staff, ...existing, ...plan, reason: "dispute" },
  { action: "propose-payable", ...staff, ...fresh, ...payable },
  { action: "approve-payable", ...staff, ...existing, ...payable, proposalDigest: other },
  {
    action: "dispute-payable",
    ...staff,
    ...existing,
    ...payable,
    fromMinor: 0,
    toMinor: 80,
    reason: "scope",
  },
  {
    action: "resolve-dispute",
    ...staff,
    ...existing,
    disputeID: 3,
    disputeRevision: 2,
    evidence,
    reason: "resolved",
  },
  {
    action: "adjust-payable",
    ...staff,
    ...existing,
    ...payable,
    direction: "decrease",
    triggerEventID: 3,
    reason: "refund",
  },
  { action: "propose-settlement", ...staff, ...fresh, ...settlement },
  { action: "approve-settlement", ...staff, ...existing, ...settlement, proposalDigest: sha },
  { action: "cancel-outflow", ...staff, ...existing, hold, reason: "not executed" },
  { action: "start-outflow", ...attempt },
  { action: "record-outflow", ...attempt, ...channel },
  { action: "mark-outflow-unknown", ...attempt, reason: "awaiting confirmation" },
  verify,
  { action: "fail-outflow", ...attempt, reason: "failed", evidence },
  {
    action: "record-remittance-return",
    ...staff,
    ...existing,
    originalEventID: 3,
    allocationKey: a,
    allocationRevision: 2,
    ...channel,
  },
  {
    action: "verify-remittance-return",
    ...staff,
    ...existing,
    originalEventID: 3,
    allocationKey: a,
    allocationRevision: 2,
    ...channel,
    recordDigest: sha,
  },
  { action: "request-outflow-reversal", ...staff, ...existing, ...reverse },
  {
    action: "review-outflow-reversal",
    ...staff,
    ...existing,
    ...reverse,
    requestDigest: other,
    decision: "approve",
  },
];

function sample(action: string) {
  const example = intents.find((entry) => entry.action === action);
  assert.ok(example);
  return example;
}

const intent = (value: unknown) => digestOutflow(parseOutflow(value));

test("P3a F02 fixed command and receipt vectors remain unchanged", () => {
  const cmd = parseFinance({
    protocol: "finance-v1",
    operationKey,
    expectedActorID: 4,
    ...scope,
    ...existing,
    action: "verify-payment",
    paymentDigest: sha,
    evidence,
  });
  const receipt = parseSafeReceipt({
    action: "verify-payment",
    operationKey,
    objectID: 51,
    revision: 3,
    resultCode: "recorded",
  });
  assert.equal(
    digestCommand(cmd),
    "52fc422df2db487811654332b45843a99725313ab09dcdadd55e30f2c99de511",
  );
  assert.equal(
    digestReceipt(cmd, receipt, sha),
    "f11404883188492a84adf4ac8a8cb300380dcffaa0cc1832fd3953391b8d6042",
  );
  assert.throws(() => parseOutflow(cmd));
  assert.throws(() => parseOutflowReceipt(receipt));
});

test("every outflow intent is closed, canonical and rejected by both active dispatch parsers", () => {
  for (const raw of intents) {
    const cmd = parseOutflow(raw);
    assert.equal(cmd.action, raw.action);
    assert.equal(intent(Object.fromEntries(Object.entries(raw).reverse())), intent(cmd));
    assert.throws(() => parseFinance(raw));
    assert.throws(() => parseCustomerFunds(raw));
    assert.throws(() => parseFinance({ ...raw, protocol: "finance-v1" }));
    assert.throws(() => parseCustomerFunds({ ...raw, protocol: "finance-v1" }));
    for (const field of Object.keys(raw)) {
      const missing: Record<string, unknown> = { ...raw };
      delete missing[field];
      assert.throws(() => parseOutflow(missing), raw.action + " " + field);
    }
    for (const key of ["approverID", "verifiedBy", "balance", "personID", "signature", "role"]) {
      assert.throws(() => parseOutflow({ ...raw, [key]: 3 }));
    }
  }
  assert.equal(new Set(intents.map(intent)).size, intents.length);
});

test("identity domains and action capabilities cannot be substituted", () => {
  for (const raw of intents) {
    if ("expectedActorID" in raw) {
      const { expectedActorID, ...rest } = raw;
      assert.throws(() => parseOutflow({ ...rest, expectedCustomerID: expectedActorID }));
    } else {
      const { expectedCustomerID, ...rest } = raw;
      assert.throws(() => parseOutflow({ ...rest, expectedActorID: expectedCustomerID }));
    }
  }
  for (const action of ["constructor", "__proto__", "refund", "verify-payment", null]) {
    assert.throws(() => parseOutflow({ ...agree, action }));
  }
  for (const value of [false, 1, "true", null])
    assert.throws(() => parseOutflow({ ...agree, agree: value }));
  assert.throws(() => parseOutflow({ ...agree, expectedActorID: 4 }));
  assert.throws(() => parseOutflow({ ...approve, expectedCustomerID: 4 }));
  assert.throws(() => parseOutflow({ ...agree, expectedRevision: 0 }));
  assert.throws(() => parseOutflow({ ...sample("request-refund"), expectedRevision: -0 }));
});

test("same key binds destination, amounts, all source revisions and the approved plan", () => {
  const baseline = intent(approve);
  for (const change of [
    { expectedActorID: 5 },
    { caseID: 18 },
    { expectedCaseRevision: 4 },
    { operationKey: c },
    { objectID: 50 },
    { expectedRevision: 1 },
    { termsVersion: 4 },
    { termsDigest: other },
    { effectiveFingerprint: sha },
    { aftercareKey: c },
    { aftercareRevision: 2 },
    { basisDigest: other },
    { refundTermsVersion: 4 },
    { planVersion: 2 },
    { planDigest: sha },
    { consentDigest: other },
    { expiresAt: "2026-12-26T08:00:01Z" },
  ])
    assert.notEqual(intent({ ...approve, ...change }), baseline);
  for (const [key, value] of Object.entries(source)) {
    if (key === "kind") {
      assert.throws(() => intent({ ...approve, entries: [{ ...source, kind: "other" }] }));
      continue;
    }
    const altered =
      typeof value === "number" ? value + 1 : key === "currency" ? "EUR" : value === a ? b : a;
    assert.notEqual(
      intent({ ...approve, entries: [{ ...source, [key]: altered }] }),
      baseline,
      key,
    );
  }
  assert.equal(intent({ ...approve, expiresAt: "2026-12-26T16:00:00+08:00" }), baseline);
  assert.throws(() => parseOutflow({ ...approve, expiresAt: "2026-12-26T08:00:00" }));
});

test("canonical sources are unique across spelling, order stays signed, no sparse or accessor arrays", () => {
  const otherSource = { ...source, allocationKey: c };
  const entries = [source, otherSource];
  assert.notEqual(
    intent({ ...agree, entries }),
    intent({ ...agree, entries: [...entries].reverse() }),
  );
  const hidden = Object.defineProperty([source], 0, { get: () => assert.fail("getter ran") });
  for (const bad of [
    [],
    [source, source],
    [source, { ...source, allocationKey: b.toUpperCase(), paymentKey: c }],
    [source, { ...otherSource, currency: "USD" }],
    [source, { ...otherSource, amountMinor: 1_000_000_000 }],
    [{ ...source, balance: 1 }],
    Array(1),
    Object.assign([source], { extra: true }),
    hidden,
  ])
    assert.throws(() => parseOutflow({ ...agree, entries: bad }), /Invalid/);
  assert.throws(() =>
    parseOutflow({ ...sample("propose-settlement"), entries: [settlementPart, settlementPart] }),
  );
});

test("invalid money, fabricated evidence and links cannot be submitted as channel facts", () => {
  for (const amountMinor of [0, -1, -0, 1.2, "1", true, 1n, 1_000_000_001, NaN, Infinity]) {
    assert.throws(() => parseOutflow({ ...agree, entries: [{ ...source, amountMinor }] }));
    assert.throws(() => parseOutflow({ ...verify, amountMinor }));
  }
  for (const proof of [
    "https://example.test/file",
    { ...evidence, reference: "https://example.test/file" },
    { ...evidence, url: "https://example.test/file" },
    { ...evidence, contentDigest: "text" },
  ])
    assert.throws(() => parseOutflow({ ...verify, evidence: proof }));
  assert.throws(() => parseOutflow({ ...verify, currency: "USD" }));
  assert.throws(() => parseOutflow({ ...verify, amountMinor: 99 }));
  assert.throws(() => parseOutflow({ ...attempt, action: "mark-outflow-unknown", ...channel }));
  assert.throws(() => parseOutflow({ ...attempt, action: "fail-outflow", reason: "unproven" }));
  assert.notEqual(intent(verify), intent({ ...verify, reference: "Trade-123" }));
});

test("payable basis, dispute ranges and remittance references cannot cross categories", () => {
  const collection = { kind: "remittance", paymentKey: a, allocationKey: b, allocationRevision: 1 };
  const commission = {
    kind: "commission",
    attributionKey: c,
    attributionRevision: 3,
    ruleVersion: 2,
  };
  const propose = { ...staff, ...fresh, action: "propose-payable", ...payable };
  assert.equal(
    new Set([service, collection, commission].map((basis) => intent({ ...propose, basis }))).size,
    3,
  );
  assert.throws(() => parseOutflow({ ...propose, basis: { ...service, ...commission } }));
  assert.throws(() => parseOutflow({ ...propose, basis: { kind: "commission" } }));
  for (const [fromMinor, toMinor] of [
    [-1, 1],
    [80, 80],
    [21, 20],
    [0, 101],
  ]) {
    assert.throws(() => parseOutflow({ ...sample("dispute-payable"), fromMinor, toMinor }));
  }
  assert.throws(() => parseOutflow({ ...sample("adjust-payable"), direction: "overwrite" }));
  assert.throws(() => parseOutflow({ ...sample("review-outflow-reversal"), decision: "auto" }));
});

test("a settlement attempt binds the exact allocation version, hold and payee", () => {
  const target = {
    ...amount,
    kind: "settlement",
    approvalID: 3,
    holdKey: a,
    holdRevision: 2,
    destinationRef: b,
    beneficiaryRef: c,
    entries: [settlementPart],
  };
  const cmd = { ...verify, hold: target };
  const hash = intent(cmd);
  for (const change of [
    { approvalID: 4 },
    { holdKey: c },
    { holdRevision: 3 },
    { destinationRef: c },
    { beneficiaryRef: a },
    { entries: [{ ...settlementPart, allocationRevision: 3 }] },
  ])
    assert.notEqual(intent({ ...cmd, hold: { ...target, ...change } }), hash);
  assert.notEqual(intent({ ...cmd, attemptKey: c }), hash);
  assert.notEqual(intent({ ...cmd, evidence: { ...evidence, contentDigest: other } }), hash);
  for (const change of [
    { amountMinor: 99 },
    { entries: [{ ...settlementPart, currency: "USD" }] },
    { entries: [{ ...settlementPart, amountMinor: 90 }] },
    { paymentKey: a },
    { entries: [] },
  ])
    assert.throws(() => parseOutflow({ ...cmd, hold: { ...target, ...change } }));
});

test("proof digest binds actor, operation, object, result and fact, customer projection stays minimal", () => {
  const cmd = parseOutflow(agree);
  const receipt = parseOutflowReceipt(refundReceipt);
  const proof = digestOutflowReceipt(cmd, receipt, sha);
  assert.notEqual(proof, intent(cmd));
  assert.notEqual(proof, digestOutflowReceipt(cmd, receipt, other));
  assert.notEqual(
    proof,
    digestOutflowReceipt(parseOutflow({ ...agree, expectedCustomerID: 8 }), receipt, sha),
  );
  assert.notEqual(proof, digestOutflowReceipt(cmd, { ...receipt, revision: 5 }, sha));
  assert.deepEqual(safeOutflowReceipt(receipt), {
    action: agree.action,
    operationKey,
    resultCode: "recorded",
  });
  const staffReceipt = { ...receipt, action: "approve-refund" };
  assert.deepEqual(safeOutflowReceipt(staffReceipt), staffReceipt);
  assert.throws(() => parseSafeReceipt(receipt));
  assert.throws(() => digestOutflowReceipt(cmd, receipt, "invalid"));
  for (const change of [
    { protocol: "finance-v1" },
    { action: "approve-refund" },
    { operationKey: c },
    { objectID: 52 },
    { revision: 0 },
    { resultCode: "paid" },
    { evidence },
    { reference: "private" },
  ])
    assert.throws(() =>
      digestOutflowReceipt(cmd, { ...receipt, ...change } as typeof receipt, sha),
    );
  assert.throws(() => safeOutflowReceipt({ ...receipt, privateNote: "do not expose" }));
});

test("a dedicated overpayment bucket does not invent an installment or delivery item", () => {
  const surplus = {
    kind: "overpayment",
    paymentKey: a,
    allocationKey: c,
    allocationRevision: 2,
    balanceRevision: 3,
    destinationRef: b,
    ...amount,
  };
  const refund = (entry: unknown) => intent({ ...agree, entries: [entry] });
  assert.notEqual(refund(surplus), refund(source));
  assert.throws(() => refund({ ...surplus, installmentID: c }));
  assert.throws(() => refund({ ...surplus, allocationKey: null }));
  assert.throws(() => refund({ ...source, kind: "overpayment" }));
});

test("pre-delivery allocation has no item yet and cannot carry a partial item binding", () => {
  const unbound = { ...source, itemKey: null, itemRevision: null };
  const refund = (entry: unknown) => intent({ ...agree, entries: [entry] });
  assert.notEqual(refund(unbound), refund(source));
  assert.throws(() => refund({ ...source, itemKey: null }));
  assert.throws(() => refund({ ...source, itemRevision: null }));
});

test("independently encoded customer agreement and receipt pin the outflow v1 domains", () => {
  const command = parseOutflow(agree);
  assert.equal(
    digestOutflow(command),
    "73429a2212f24f038254da3d5a5642d1037e0083a515edc8b6583fa95fd58c8e",
  );
  assert.equal(
    digestOutflowReceipt(command, parseOutflowReceipt(refundReceipt), sha),
    "e17633a32049f74a0c37ea921bb61f9987542ef97fde961f6c5cc95df352c08d",
  );
});

function* mutations(value: unknown): Generator<unknown> {
  if (value && typeof value === "object") {
    if (Array.isArray(value)) {
      for (const [index, item] of value.entries()) {
        for (const change of mutations(item)) yield value.with(index, change);
      }
    } else {
      for (const [key, item] of Object.entries(value)) {
        for (const change of mutations(item)) yield { ...value, [key]: change };
      }
    }
    return;
  }
  if (typeof value === "number") yield value + 1;
  else if (typeof value === "string") {
    if (value.length === 36) yield value === a ? b : a;
    else if (value.length === 64) yield value === sha ? other : sha;
    else if (value === "CNY") yield "USD";
    else if (value.includes("T") && value.includes(":")) yield "2027-01-01T00:00:00Z";
    else yield value + "x";
  } else yield 1;
}

test("mutating any canonical intent leaf is rejected or changes the signed input", () => {
  for (const raw of intents) {
    const cmd = parseOutflow(raw);
    const expected = digestOutflow(cmd);
    for (const changed of mutations(cmd)) {
      let parsed;
      try {
        parsed = parseOutflow(changed);
      } catch (error) {
        assert.match(String(error), /Invalid|Expected positive/);
        continue;
      }
      assert.notEqual(digestOutflow(parsed), expected, cmd.action);
    }
  }
});

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  parseCustomerFunds,
  parseFinance,
  parseSafeReceipt,
  customerReceipt,
  financeReceipt,
} from "../src/lib/finance/protocol.ts";
import { digestCommand, digestReceipt, digestTerms } from "../src/lib/finance/digest.ts";
import { quoteContractFingerprintV3, validateQuoteV3Stored } from "../src/lib/quote-v3-contract.ts";
import { quoteV3ContractFixture } from "./helpers/quote-v3-contract-fixture.ts";

const key = "12345678-1234-4234-8234-123456789abc";
const a = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const b = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const c = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const sha = "a".repeat(64);
const other = "b".repeat(64);
const at = "2026-12-18T12:00:00.000Z";
const expiresAt = "2026-12-20T12:00:00.000Z";
const actor = { protocol: "finance-v1", operationKey: key, expectedActorID: 4 };
const scope = { caseID: 17, expectedCaseRevision: 3 };
const staff = { ...actor, ...scope };
const customer = { protocol: "finance-v1", operationKey: key, expectedCustomerID: 4, ...scope };
const fresh = { objectID: null, expectedRevision: 0 };
const existing = { objectID: 51, expectedRevision: 2 };
const proof = { source: "channel", reference: a, contentDigest: sha };
const subject = { kind: "company" };
const provider = { kind: "provider", id: 5 };
const amount = { currency: "CNY", amountMinor: 100 };
const termsRef = { termsVersion: 3, termsDigest: sha, effectiveFingerprint: other };
const plan = {
  protocol: "finance-terms-v1",
  caseID: 17,
  quoteID: 51,
  quoteRevision: 2,
  contractFingerprint: sha,
  effectiveFingerprint: other,
  currency: "CNY",
  totalMinor: 100,
  lines: [
    {
      sourceVersion: 2,
      lineId: key,
      currency: "CNY",
      amountMinor: 100,
      direction: "pay-hua",
      purpose: "service",
      payee: subject,
      beneficiary: null,
      refundTermsVersion: 1,
      publicNote: "按约退款",
      prepayment: "required",
      installments: [{ installmentID: a, ...amount, node: "start", deadline: { at } }],
    },
  ],
};
const submit = {
  ...staff,
  ...fresh,
  action: "submit-terms",
  terms: plan,
  previousVersion: 0,
  expiresAt,
};
const sign = {
  ...customer,
  ...existing,
  ...termsRef,
  action: "sign-supplement",
  approvalID: 31,
  envelopeDigest: other,
  agree: true,
};
const payment = {
  ...staff,
  ...fresh,
  action: "register-payment",
  ...amount,
  channel: "fixture",
  merchantAccountID: 15,
  direction: "inbound",
  payee: subject,
  payerRef: c,
  reference: "Trade-123",
  occurredAt: at,
  evidence: proof,
};
const review = { ...staff, ...existing, paymentDigest: sha };
const verify = { ...review, action: "verify-payment", evidence: proof };
const lead = {
  ...customer,
  ...fresh,
  action: "submit-payment-evidence",
  ...amount,
  occurredAt: at,
  payee: subject,
  evidence: proof,
};
const target = {
  lineId: key,
  sourceVersion: 2,
  lineRevision: 5,
  installmentID: b,
  installmentRevision: 2,
  purpose: "collection",
  payee: subject,
  beneficiary: provider,
  ...amount,
};
const first = { ...target, sourceDetailID: a };
const second = { ...target, sourceDetailID: b, installmentID: c };
const allocation = {
  ...staff,
  ...existing,
  ...termsRef,
  action: "allocate",
  batchKey: c,
  entries: [first, second],
};
const move = {
  ...target,
  paymentKey: a,
  allocationKey: b,
  allocationRevision: 2,
  balanceRevision: 3,
};
const group = { ...termsRef, payerCustomerID: 4, expiresAt, entries: [move] };
const consent = { ...customer, ...fresh, ...group, action: "authorize-transfer", agree: true };
const transfer = { ...staff, ...existing, ...group, action: "transfer", consentDigest: sha };
const revoke = { ...customer, ...existing, action: "revoke-transfer", consentDigest: sha };
const grant = {
  ...actor,
  action: "grant-staff",
  targetStaffID: 12,
  personID: a,
  grantRevision: 0,
  teamID: 1,
  scopeCaseID: 17,
  payee: subject,
  capability: "verify-payment",
  startsAt: at,
  expiresAt,
};
const correction = {
  ...staff,
  ...existing,
  action: "request-correction",
  originalEventID: 12,
  impactDigest: sha,
  reason: "复核差异",
  evidence: proof,
  change: { kind: "reassign", targetCaseID: 31, expectedTargetCaseRevision: 6 },
};
const reconcile = {
  ...staff,
  ...fresh,
  action: "reconcile",
  channel: "fixture",
  merchantAccountID: 1,
  payee: subject,
  currency: "EUR",
  businessDate: "2026-12-18",
  cutoffEventID: 56,
  sourceDigest: sha,
};
const receipt = {
  action: "verify-payment",
  operationKey: key,
  objectID: 51,
  revision: 3,
  resultCode: "recorded",
};

function reverse(raw: unknown): unknown {
  if (Array.isArray(raw)) return raw.map(reverse);
  if (!raw || typeof raw !== "object") return raw;
  return Object.fromEntries(
    Object.entries(raw)
      .reverse()
      .map(([k, v]) => [k, reverse(v)]),
  );
}
const staffDigest = (raw: unknown) => digestCommand(parseFinance(raw));
const customerDigest = (raw: unknown) => digestCommand(parseCustomerFunds(raw));

test("FIN08 staff commands round-trip under the exact action schema", () => {
  const staffGrant = { ...actor, targetStaffID: 12, personID: a, grantRevision: 1 };
  const customerGrant = { ...staff, targetCustomerID: 8, grantRevision: 1 };
  const commands = [
    {
      ...actor,
      action: "bind-person",
      targetStaffID: 12,
      personID: a,
      grantRevision: 0,
      rosterRef: b,
    },
    grant,
    { ...staffGrant, action: "revoke-staff", grantID: 2, reason: "期满" },
    {
      ...customerGrant,
      action: "grant-customer",
      capability: "view-funds",
      startsAt: at,
      expiresAt,
    },
    { ...customerGrant, action: "revoke-customer", grantID: 1, reason: "撤回" },
    submit,
    { ...staff, ...existing, ...termsRef, action: "approve-terms", jointDigest: other },
    payment,
    verify,
    { ...review, action: "reject-payment", reason: "凭据不符" },
    allocation,
    correction,
    { ...correction, change: { kind: "reverse", ...amount } },
    { ...correction, change: { kind: "amend-evidence", replacement: proof } },
    {
      ...staff,
      ...existing,
      action: "review-correction",
      requestDigest: sha,
      decision: "approve",
      reason: "已核对",
    },
    transfer,
    reconcile,
  ];
  for (const cmd of commands) {
    const parsed = parseFinance(cmd);
    assert.deepEqual(parsed, cmd);
    assert.equal(staffDigest(reverse(cmd)), digestCommand(parsed));
    assert.throws(() => parseCustomerFunds(cmd));
    assert.throws(() => parseFinance({ ...cmd, verifiedBy: 42 }));
  }
});

test("FIN03 customer actions require their own identity and explicit separate agreement", () => {
  for (const cmd of [sign, lead, consent, revoke]) {
    assert.deepEqual(parseCustomerFunds(cmd), cmd);
    assert.equal(customerDigest(cmd), customerDigest(reverse(cmd)));
    assert.throws(() => parseFinance(cmd));
    assert.throws(() => parseCustomerFunds({ ...cmd, expectedActorID: 4 }));
    assert.notEqual(
      customerDigest(cmd),
      customerDigest({
        ...cmd,
        expectedCustomerID: 8,
        ...(cmd === consent ? { payerCustomerID: 8 } : {}),
      }),
    );
  }
  for (const cmd of [sign, consent]) {
    for (const agree of [false, undefined, 1, "true"])
      assert.throws(() => parseCustomerFunds({ ...cmd, agree }));
  }
  for (const action of [
    "confirm",
    "confirm-amendment",
    "verify-payment",
    "refund",
    "settle",
    "__proto__",
    "constructor",
  ]) {
    assert.throws(() => parseCustomerFunds({ ...sign, action }));
    assert.throws(() => parseFinance({ ...payment, action }));
  }
  assert.throws(() => parseCustomerFunds({ ...consent, payerCustomerID: 7 }));
  assert.throws(() => parseCustomerFunds({ ...lead, payerRef: b }));
  assert.throws(() => parseCustomerFunds({ ...revoke, agree: true }));
});

test("FIN08 canonical bytes bind principal, operation, action, case, target and all revisions", () => {
  const original = staffDigest(verify);
  assert.match(original, /^[0-9a-f]{64}$/);
  assert.equal(staffDigest({ ...verify, operationKey: key.toUpperCase() }), original);
  for (const change of [
    { expectedActorID: 5 },
    { caseID: 7 },
    { expectedCaseRevision: 4 },
    { operationKey: a },
    { objectID: 42 },
    { expectedRevision: 3 },
    { paymentDigest: other },
    { evidence: { ...proof, contentDigest: other } },
  ]) {
    assert.notEqual(original, staffDigest({ ...verify, ...change }));
  }
  assert.notEqual(original, staffDigest({ ...review, action: "reject-payment", reason: "不符" }));
  assert.equal(
    staffDigest({ ...payment, occurredAt: "2026-12-18T20:00+08:00" }),
    staffDigest(payment),
  );
  assert.notEqual(staffDigest({ ...payment, currency: "USD" }), staffDigest(payment));
  assert.notEqual(staffDigest({ ...payment, amountMinor: 99 }), staffDigest(payment));
  assert.notEqual(staffDigest({ ...payment, reference: "Trade-124" }), staffDigest(payment));
  const parsed = parseFinance(verify);
  assert.equal(
    original,
    createHash("sha256")
      .update("finance-v1/staff\0" + JSON.stringify(parsed))
      .digest("hex"),
  );
  assert.equal(
    customerDigest(lead),
    createHash("sha256")
      .update("finance-v1/customer\0" + JSON.stringify(parseCustomerFunds(lead)))
      .digest("hex"),
  );
});

test("FIN03 changing a line or beneficiary changes the digest, object key order does not", () => {
  const original = staffDigest(allocation);
  assert.equal(original, staffDigest(reverse(allocation)));
  for (const change of [
    { beneficiary: { ...provider, id: 8 } },
    { lineId: b },
    { sourceVersion: 3 },
    { installmentID: a },
    { lineRevision: 4 },
    { installmentRevision: 3 },
    { sourceDetailID: c },
  ]) {
    assert.notEqual(
      original,
      staffDigest({ ...allocation, entries: [{ ...first, ...change }, second] }),
    );
  }
  assert.notEqual(original, staffDigest({ ...allocation, entries: [second, first] }));
  assert.notEqual(original, staffDigest({ ...allocation, termsVersion: 4 }));
  const originalTransfer = customerDigest(consent);
  for (const change of [
    { paymentKey: b },
    { allocationKey: c },
    { balanceRevision: 4 },
    { allocationRevision: 3 },
    { amountMinor: 1 },
    { beneficiary: { ...provider, id: 8 } },
  ]) {
    assert.notEqual(
      originalTransfer,
      customerDigest({ ...consent, entries: [{ ...move, ...change }] }),
    );
  }
  assert.notEqual(customerDigest({ ...consent, expiresAt: at }), originalTransfer);
  assert.notEqual(staffDigest({ ...transfer, consentDigest: other }), staffDigest(transfer));
});

test("FIN03 terms use their own domain, do not rewrite old quote bytes or fingerprints", () => {
  const quote = quoteV3ContractFixture();
  const before = JSON.stringify(quote);
  const parsed = parseFinance(submit);
  assert.equal(parsed.action, "submit-terms");
  if (parsed.action !== "submit-terms") assert.fail();
  const hash = digestTerms(parsed.terms);
  assert.equal(hash, "ff7e72ae2213a54009f36f8b88e73e53efb16c7cc447d35567ea05a07bcea9ac");
  assert.equal(hash, digestTerms(reverse(plan)));
  assert.equal(
    hash,
    createHash("sha256")
      .update("finance-terms-v1\0" + JSON.stringify(parsed.terms))
      .digest("hex"),
  );
  assert.notEqual(hash, digestCommand(parsed));
  const changes = { ...plan, lines: [{ ...plan.lines[0], publicNote: "退款约定修订" }] };
  assert.notEqual(hash, digestTerms(changes));
  assert.notEqual(staffDigest({ ...submit, terms: changes }), digestCommand(parsed));
  assert.throws(() => parseFinance({ ...submit, caseID: 18 }));
  assert.throws(() => parseFinance({ ...submit, terms: quote }));
  assert.throws(() => parseFinance({ ...submit, quote }));
  assert.throws(() => digestTerms({ ...plan, depositNote: "0" }));
  assert.equal(
    quoteContractFingerprintV3(quote),
    "69ff46a6b2c3489969748ffc359afe342ed976e62e3e5a32529ee06de739dc65",
  );
  assert.equal(JSON.stringify(validateQuoteV3Stored(quote)), before);
  assert.equal(JSON.stringify(quote), before);
});

test("FIN08 reject injected fields, ambiguous amounts, identities, evidence URLs and invalid times", () => {
  for (const cmd of [
    { ...payment, balance: 1 },
    { ...payment, status: "verified" },
    { ...payment, actor: { id: 4 } },
    { ...payment, expectedCustomerID: 1 },
    { ...payment, expectedActorID: "4" },
    { ...payment, operationKey: "abc" },
    { ...payment, caseID: 0 },
    { ...payment, protocol: "finance-terms-v1" },
    { ...payment, expectedRevision: 1 },
    { ...payment, objectID: 1 },
    { ...verify, expectedRevision: 0 },
    { ...payment, direction: "outbound" },
    { ...payment, occurredAt: "2026-12-18T12:00" },
    { ...payment, currency: "JPY" },
    { ...verify, evidence: { ...proof, reference: "https://example.invalid/secret" } },
    { ...verify, evidence: { ...proof, reference: "image.png" } },
    { ...verify, evidence: { ...proof, token: "private" } },
    { ...verify, evidence: { ...proof, source: "manual" } },
    { ...grant, caseID: 17 },
    { ...grant, expiresAt: at },
    { ...grant, capability: "admin" },
    { ...reconcile, businessDate: "2026-02-29" },
    { ...correction, change: { ...correction.change, targetCaseID: 17 } },
    { ...correction, change: { kind: "reverse", ...amount, targetCaseID: 31 } },
  ]) {
    assert.throws(() => parseFinance(cmd));
  }
  for (const amountMinor of [0, -1, 1.5, "1", 1_000_000_001, 1n])
    assert.throws(() => parseFinance({ ...payment, amountMinor }));
  const input = { ...verify };
  Object.defineProperty(input, "token", { value: "private" });
  assert.throws(() => parseFinance(input));
  let reads = 0;
  const getter = Object.defineProperty({ ...verify }, "action", {
    enumerable: true,
    get() {
      reads++;
      return "verify-payment";
    },
  });
  assert.throws(() => parseFinance(getter));
  assert.equal(reads, 0);
  const injected = { ...parseFinance(verify), balance: 4 };
  assert.throws(() => digestCommand(injected));
});

test("sources are unique after UUID normalization, arrays dense, purpose and currency consistent", () => {
  const unsafe = [first];
  Object.defineProperty(unsafe, "ignored", { value: 1 });
  for (const entries of [
    [],
    new Array(2),
    unsafe,
    [first, { ...second, sourceDetailID: a.toUpperCase() }],
    [first, { ...second, currency: "EUR" }],
    [{ ...first, beneficiary: null }],
    [{ ...first, payee: provider }],
    [{ ...first, purpose: "deposit" }],
    [{ ...first, amountMinor: "100" }],
    [{ ...first, free: 100 }],
  ]) {
    assert.throws(() => parseFinance({ ...allocation, entries }));
  }
  assert.throws(() =>
    parseFinance({ ...allocation, entries: [{ ...first, amountMinor: 1_000_000_000 }, second] }),
  );
  assert.throws(() =>
    parseCustomerFunds({
      ...consent,
      entries: [move, { ...move, allocationKey: b.toUpperCase(), installmentID: c }],
    }),
  );
  assert.throws(() =>
    parseFinance({ ...transfer, entries: [move, { ...move, allocationRevision: 3 }] }),
  );
  assert.throws(() => parseFinance({ ...transfer, entries: [{ ...move, consumed: true }] }));
});

test("FIN08 receipt projections are minimal, bound to the action, original key, result and facts", () => {
  const cmd = parseFinance(verify);
  const parsed = parseSafeReceipt(receipt);
  assert.deepEqual(parsed, receipt);
  assert.deepEqual(financeReceipt(parsed), receipt);
  assert.throws(() => customerReceipt(parsed));
  const publicResult = { ...receipt, action: "sign-supplement" };
  const customerResult = parseSafeReceipt(publicResult);
  assert.deepEqual(customerReceipt(customerResult), {
    action: "sign-supplement",
    operationKey: key,
    resultCode: "recorded",
  });
  assert.throws(() => financeReceipt(customerResult));
  for (const change of [
    { action: "unknown" },
    { operationKey: 1 },
    { objectID: null },
    { revision: 0 },
    { resultCode: "private reason" },
    { signature: "secret" },
    { reference: "raw" },
  ]) {
    assert.throws(() => parseSafeReceipt({ ...receipt, ...change }));
  }
  const hash = digestReceipt(cmd, parsed, sha);
  assert.notEqual(hash, digestCommand(cmd));
  assert.notEqual(hash, digestReceipt(cmd, parsed, other));
  assert.notEqual(hash, digestReceipt(cmd, { ...parsed, revision: 4 }, sha));
  assert.notEqual(
    hash,
    digestReceipt(parseFinance({ ...verify, expectedActorID: 5 }), parsed, sha),
  );
  assert.throws(() => digestReceipt(cmd, { ...parsed, operationKey: b }, sha));
  assert.throws(() => digestReceipt(cmd, customerResult, sha));
  assert.throws(() => digestReceipt(cmd, parsed, "missing"));
});

test("v1 digest vectors fix field order independently of the production readers", () => {
  assert.equal(
    staffDigest(verify),
    "52fc422df2db487811654332b45843a99725313ab09dcdadd55e30f2c99de511",
  );
  assert.equal(
    customerDigest(lead),
    "7940a983fd986d07d76d9c82157eae152d825a9b6d859700ac1f716b49b9fdc9",
  );
  assert.equal(
    digestReceipt(parseFinance(verify), parseSafeReceipt(receipt), sha),
    "f11404883188492a84adf4ac8a8cb300380dcffaa0cc1832fd3953391b8d6042",
  );
});

test("raw channel reference survives until channel-specific verification", () => {
  const reference = " Trade-123 ";
  const cmd = parseFinance({ ...payment, reference });
  assert.equal(cmd.action, "register-payment");
  assert.equal(cmd.reference, reference);
  assert.notEqual(digestCommand(cmd), staffDigest(payment));
  assert.throws(() => parseFinance({ ...payment, reference: "  " }));
});

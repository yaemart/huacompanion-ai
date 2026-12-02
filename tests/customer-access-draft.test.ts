import assert from "node:assert/strict";
import test from "node:test";
const target = { kind: "service-case" as const, id: 8 };
const command = {
  action: "grant",
  expectedActorID: 2,
  customerID: 4,
  target,
  capability: "view",
  expected: { view: 0, confirm: 0 },
  origin: { kind: "independent" },
  reason: "Fictional reviewed grant",
  evidence: "Fictional representative evidence",
};
const key = "11111111-1111-4111-8111-111111111111";
const cutover = {
  version: 1 as const,
  customerID: 4,
  baselineDigest: "a".repeat(64),
  inquiryIDs: [7],
  caseIDs: [8, 9],
  importedViews: 3,
  reviewCases: [9],
};
test("staff access draft freezes subject and original body across unknown outcomes", async () => {
  const d = await import("../src/components/customer/access-draft.ts");
  const draft = d.beginAccessDraft(2, 4, target, command, key);
  assert.equal(draft.state, "pending");
  assert.equal(d.restoreAccessDraft(JSON.stringify(draft), 3, target), undefined);
  assert.equal(d.restoreAccessDraft(JSON.stringify(draft), 2, target)?.state, "unknown");
  const unknown = d.settleAccessDraft(draft, undefined, false)!;
  assert.equal(unknown.state, "unknown");
  assert.equal(d.settleAccessDraft(unknown, 409, false)?.state, "unknown");
  assert.equal(d.settleAccessDraft(draft, 409, false)?.state, "editing");
  assert.equal(d.settleAccessDraft(unknown, 401, false), undefined);
  assert.equal(d.settleAccessDraft(unknown, 403, false), undefined);
  assert.equal(d.settleAccessDraft(unknown, 200, false)?.body, draft.body);
  const receipt = {
    customerID: 4,
    target,
    revisions: { view: 1, confirm: 0 },
    changedCount: 1,
    replayed: true,
  };
  assert.equal(d.validAccessReceipt(draft, receipt), true);
  for (const bad of [
    null,
    { ...receipt, customerID: 5 },
    { ...receipt, target: { ...target, id: 9 } },
    { ...receipt, changedCount: -1 },
    { ...receipt, replayed: "yes" },
    { ...receipt, revisions: { view: 0, confirm: -1 } },
  ])
    assert.equal(d.validAccessReceipt(draft, bad), false);
  assert.equal(d.settleAccessDraft(unknown, 200, d.validAccessReceipt(draft, receipt)), undefined);
  const original = draft.body;
  command.evidence = "Fictional different evidence after submit";
  assert.equal(draft.body, original);
  for (const override of [
    { staffID: 3 },
    { customerID: 5 },
    { target: { ...target, id: 9 } },
    { operationKey: "invalid" },
    { body: JSON.stringify({ ...command, expectedActorID: 3, operationKey: key }) },
    { body: JSON.stringify({ ...command, target: { kind: "inquiry", id: 8 }, operationKey: key }) },
  ])
    assert.equal(
      d.restoreAccessDraft(JSON.stringify({ ...draft, ...override }), 2, target),
      undefined,
    );
});

test("cutover draft checks explicit confirmations, exact receipts and malformed outcomes", async () => {
  const d = await import("../src/components/customer/access-draft.ts");
  const input = {
    action: "apply-cutover",
    expectedActorID: 2,
    customerID: 4,
    baselineDigest: "a".repeat(64),
    reason: "Fictional full cutover review",
    confirmations: [{ caseID: 8, evidence: "Fictional representative evidence" }],
  };
  const draft = d.beginAccessDraft(2, 4, target, input, key, undefined, cutover);
  const receipt = {
    customerID: 4,
    cutoverID: 10,
    revision: 1,
    importedViews: 3,
    confirmedCases: 1,
    reviewCases: [9],
    replayed: false,
  };
  assert.equal(d.validAccessReceipt(draft, receipt), true);
  for (const value of [
    { ...receipt, confirmedCases: 0 },
    { ...receipt, reviewCases: [8] },
    { ...receipt, reviewCases: [9, 9] },
    { ...receipt, cutoverID: 0 },
    { ...receipt, extra: true },
    { ...receipt, customerID: 5 },
  ])
    assert.equal(d.validAccessReceipt(draft, value), false);
  for (const body of [
    { ...input, confirmations: [...input.confirmations, ...input.confirmations] },
    { ...input, baselineDigest: "bad" },
    { ...input, force: true },
    { ...input, reason: "short" },
  ])
    assert.throws(() => d.beginAccessDraft(2, 4, target, body, key));
  assert.equal(d.settleAccessDraft(draft, NaN, false)?.state, "unknown");
  assert.equal(d.settleAccessDraft(draft, 200, false)?.state, "unknown");
});

test("grant receipt enforces exact capability revisions and cascade source counts", async () => {
  const d = await import("../src/components/customer/access-draft.ts");
  const draft = d.beginAccessDraft(2, 4, target, command, key);
  const receipt = {
    customerID: 4,
    target,
    revisions: { view: 1, confirm: 0 },
    changedCount: 1,
    replayed: true,
  };
  for (const bad of [
    { ...receipt, revisions: { view: 0, confirm: 0 }, changedCount: 0 },
    { ...receipt, revisions: { view: 2, confirm: 0 } },
    { ...receipt, revisions: { view: 1, confirm: 1 } },
    { ...receipt, changedCount: 2 },
  ]) {
    assert.equal(d.validAccessReceipt(draft, bad), false);
    assert.equal(
      d.settleAccessDraft(draft, 200, d.validAccessReceipt(draft, bad))?.state,
      "unknown",
    );
  }
  for (const action of ["revoke-source", "revoke-capability"]) {
    const base = {
      expectedActorID: 2,
      customerID: 4,
      target,
      capability: "view",
      reason: "Fictional reviewed revoke",
    };
    const revoke = d.beginAccessDraft(
      2,
      4,
      target,
      {
        ...base,
        action,
        expected: { view: 4, confirm: 2 },
        ...(action === "revoke-source" ? { sourceID: 7 } : {}),
      },
      key,
    );
    const result = { ...receipt, revisions: { view: 5, confirm: 3 }, changedCount: 2 };
    assert.equal(d.validAccessReceipt(revoke, result), true);
    assert.equal(d.validAccessReceipt(revoke, { ...result, changedCount: 1 }), false);
    assert.equal(
      d.validAccessReceipt(revoke, { ...result, revisions: { view: 5, confirm: 4 } }),
      false,
    );
  }
  const inquiry = { kind: "inquiry" as const, id: 8 };
  const i = d.beginAccessDraft(2, 4, inquiry, { ...command, target: inquiry }, key);
  assert.equal(
    d.validAccessReceipt(i, { ...receipt, target: inquiry, revisions: { view: 1, confirm: 1 } }),
    false,
  );
});

test("cutover receipt rejects impossible revision and coverage without clearing original key", async () => {
  const d = await import("../src/components/customer/access-draft.ts");
  const draft = d.beginAccessDraft(
    2,
    4,
    target,
    {
      action: "apply-cutover",
      expectedActorID: 2,
      customerID: 4,
      baselineDigest: "a".repeat(64),
      reason: "Fictional full cutover review",
      confirmations: [{ caseID: 8, evidence: "Fictional explicit evidence" }],
    },
    key,
    undefined,
    cutover,
  );
  const receipt = {
    customerID: 4,
    cutoverID: 10,
    revision: 1,
    importedViews: 3,
    confirmedCases: 1,
    reviewCases: [9],
    replayed: true,
  };
  assert.equal(d.validAccessReceipt(draft, receipt), true);
  for (const bad of [
    { ...receipt, revision: 99, importedViews: 0 },
    { ...receipt, revision: 2 },
    { ...receipt, importedViews: 2 },
    { ...receipt, importedViews: 301 },
    { ...receipt, importedViews: 103 },
    { ...receipt, reviewCases: Array.from({ length: 200 }, (_, i) => i + 100) },
  ]) {
    assert.equal(d.validAccessReceipt(draft, bad), false);
    const pending = d.settleAccessDraft(draft, 200, d.validAccessReceipt(draft, bad))!;
    assert.equal(pending.state, "unknown");
    assert.equal(pending.body, draft.body);
    assert.equal(pending.operationKey, draft.operationKey);
  }
});

test("cutover restore binds literal target to current page rather than coercing stored values", async () => {
  const d = await import("../src/components/customer/access-draft.ts");
  const draft = d.beginAccessDraft(
    2,
    4,
    target,
    {
      action: "apply-cutover",
      expectedActorID: 2,
      customerID: 4,
      baselineDigest: "a".repeat(64),
      reason: "Fictional full cutover review",
      confirmations: [],
    },
    key,
  );
  for (const changed of [
    { kind: ["inquiry"], id: 5 },
    { kind: "inquiry", id: 5 },
    { ...target, id: 9 },
  ])
    assert.equal(
      d.restoreAccessDraft(JSON.stringify({ ...draft, target: changed }), 2, target),
      undefined,
    );
  assert.equal(d.restoreAccessDraft(JSON.stringify(draft), 2, target)?.state, "unknown");
});

test("safe revision values exceed record ID bounds without truncating receipts", async () => {
  const d = await import("../src/components/customer/access-draft.ts");
  const body = { ...command, expected: { view: 2147483648, confirm: 0 } };
  const draft = d.beginAccessDraft(2, 4, target, body, key);
  assert.equal(
    d.validAccessReceipt(draft, {
      customerID: 4,
      target,
      revisions: { view: 2147483649, confirm: 0 },
      changedCount: 1,
      replayed: true,
    }),
    true,
  );
  assert.equal(
    d.validAccessReceipt(draft, {
      customerID: 4,
      target,
      revisions: { view: 1, confirm: 0 },
      changedCount: 1,
      replayed: true,
    }),
    false,
  );
});

test("review1 bound revocation metadata survives restore; malformed expectations fail without changing original POST", async () => {
  const d = await import("../src/components/customer/access-draft.ts");
  const revoke = {
    action: "revoke-source",
    expectedActorID: 2,
    customerID: 4,
    target,
    capability: "view",
    expected: { view: 7, confirm: 3 },
    sourceID: 11,
    reason: "Fictional reviewed cascade revocation",
  };
  const expectedReceipt = { changedCount: 5, revisions: { view: 8, confirm: 4 } };
  const legacy = d.beginAccessDraft(2, 4, target, revoke, key);
  const bound = d.beginAccessDraft(2, 4, target, revoke, key, expectedReceipt);
  assert.deepEqual(
    d.restoreAccessDraft(JSON.stringify(bound), 2, target)?.expectedReceipt,
    expectedReceipt,
  );
  assert.equal(bound.body, legacy.body);
  assert.ok(
    d.restoreAccessDraft(JSON.stringify(legacy), 2, target),
    "pre-upgrade cache remains readable with original body/key",
  );
  for (const bad of [
    null,
    { changedCount: 0, revisions: { view: 8, confirm: 4 } },
    { changedCount: 5, revisions: { view: 7, confirm: 4 } },
    { ...expectedReceipt, other: 1 },
  ])
    assert.equal(
      d.restoreAccessDraft(JSON.stringify({ ...bound, expectedReceipt: bad }), 2, target),
      undefined,
    );
});

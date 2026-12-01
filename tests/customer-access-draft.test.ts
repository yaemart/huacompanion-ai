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
test("staff access draft freezes subject and original body across unknown outcomes", async () => {
  const d = await import("../src/components/customer/access-draft.ts");
  const draft = d.beginAccessDraft(2, 4, target, command, key);
  assert.equal(draft.state, "pending");
  assert.equal(d.restoreAccessDraft(JSON.stringify(draft), 3), undefined);
  assert.equal(d.restoreAccessDraft(JSON.stringify(draft), 2)?.state, "unknown");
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
    assert.equal(d.restoreAccessDraft(JSON.stringify({ ...draft, ...override }), 2), undefined);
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
  const draft = d.beginAccessDraft(2, 4, target, input, key);
  const receipt = {
    customerID: 4,
    cutoverID: 10,
    revision: 1,
    importedViews: 2,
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

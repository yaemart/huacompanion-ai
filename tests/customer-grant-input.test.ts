import assert from "node:assert/strict";
import test from "node:test";
import { grantBasis, independentGrant } from "../src/components/customer/grant-input.ts";
const target = { kind: "service-case" as const, id: 8 };
const empty = { revisions: { view: 0, confirm: 0 }, capabilities: { view: false, confirm: false } };
const active = { revisions: { view: 7, confirm: 3 }, capabilities: { view: true, confirm: false } };
const fields = {
  capability: "view",
  reason: "Fictional explicit reason",
  evidence: "Fictional verified business identity",
  independent: true,
  representative: false,
};
test("grant basis rejects malformed and inconsistent capabilities without guessing versions", () => {
  for (const value of [
    null,
    {},
    { ...empty, revisions: { view: -1, confirm: 0 } },
    { ...empty, revisions: { view: 0, confirm: 0, other: 1 } },
    { ...empty, capabilities: { view: true, confirm: false } },
    { ...active, capabilities: { view: false, confirm: true } },
  ])
    assert.throws(() => grantBasis(value));
  assert.deepEqual(grantBasis(active), active);
});
test("independent grant binds explicit scope and current versions without a pre-generated key", () => {
  assert.deepEqual(independentGrant(2, 4, target, active, fields), {
    action: "grant",
    expectedActorID: 2,
    customerID: 4,
    target,
    expected: { view: 7, confirm: 3 },
    capability: "view",
    origin: { kind: "independent" },
    reason: fields.reason,
    evidence: fields.evidence,
  });
});
test("zero selection, missing evidence and unacknowledged independent origin cannot submit", () => {
  for (const bad of [
    { ...fields, capability: "" },
    { ...fields, evidence: "short" },
    { ...fields, reason: "short" },
    { ...fields, independent: false },
  ])
    assert.throws(() => independentGrant(2, 4, target, empty, bad));
});
test("confirmation is explicit, requires current view and representative acknowledgement, never inquiry", () => {
  const confirm = { ...fields, capability: "confirm-quote", representative: true };
  assert.throws(() => independentGrant(2, 4, target, empty, confirm));
  assert.throws(() =>
    independentGrant(2, 4, target, active, { ...confirm, representative: false }),
  );
  assert.throws(() => independentGrant(2, 4, { kind: "inquiry", id: 8 }, active, confirm));
  assert.equal(independentGrant(2, 4, target, active, confirm).capability, "confirm-quote");
});
test("staff/customer/target bounds and 16KiB body are checked before saving", () => {
  for (const staff of [0, 2147483648])
    assert.throws(() => independentGrant(staff, 4, target, active, fields));
  assert.throws(() =>
    independentGrant(2, 4, target, active, {
      ...fields,
      reason: "\u0001".repeat(2000),
      evidence: "\u0001".repeat(2000),
    }),
  );
});

test("versions use the safe integer contract rather than record ID bounds", () => {
  const large = {
    revisions: { view: 2147483648, confirm: 0 },
    capabilities: { view: true, confirm: false },
  };
  assert.deepEqual(grantBasis(large), large);
  assert.deepEqual(independentGrant(2, 4, target, large, fields).expected, large.revisions);
});

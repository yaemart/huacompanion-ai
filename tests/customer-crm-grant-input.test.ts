import assert from "node:assert/strict";
import test from "node:test";
import { crmSource, crmGrant } from "../src/components/customer/crm-grant-input.ts";
const target = { kind: "service-case" as const, id: 8 };
const basis = {
  revisions: { view: 7, confirm: 3 },
  capabilities: { view: true, confirm: false },
  crmSource: { target, linkID: 11, linkRevision: 4 },
};
const fields = {
  source: "11:4",
  capability: "view",
  reason: "Fictional CRM grant reason",
  evidence: "Fictional scoped identity evidence",
  representative: false,
  acknowledged: true,
};
test("CRM grant binds only explicit current link and target, never independent fallback or generated key", () => {
  assert.deepEqual(crmGrant(2, 4, target, basis, fields), {
    action: "grant",
    expectedActorID: 2,
    customerID: 4,
    target,
    expected: { view: 7, confirm: 3 },
    capability: "view",
    reason: fields.reason,
    evidence: fields.evidence,
    origin: { kind: "crm-link", linkID: 11, linkRevision: 4 },
  });
  assert.equal(crmSource({ ...basis, crmSource: null }, target), undefined);
});
test("absent or unselected source, changed revision and missing acknowledgement cannot produce a grant", () => {
  for (const f of [
    { ...fields, source: "" },
    { ...fields, capability: "" },
    { ...fields, source: "12:4" },
    { ...fields, source: "11:3" },
    { ...fields, acknowledged: false },
    { ...fields, evidence: "short" },
  ])
    assert.throws(() => crmGrant(2, 4, target, basis, f));
  assert.throws(() => crmGrant(2, 4, target, { ...basis, crmSource: null }, fields));
});
test("metadata is exact target-bound and rejects arbitrary fields, inactive or malformed IDs/revisions", () => {
  for (const source of [
    { ...basis.crmSource, target: { ...target, id: 9 } },
    { ...basis.crmSource, target: { kind: "inquiry", id: 8 } },
    { ...basis.crmSource, linkID: 2147483648 },
    { ...basis.crmSource, linkRevision: 0 },
    { ...basis.crmSource, linkRevision: 1.5 },
    { ...basis.crmSource, clientName: "private" },
    { ...basis.crmSource, active: false },
  ])
    assert.throws(() => crmGrant(2, 4, target, { ...basis, crmSource: source }, fields));
});
test("CRM confirmation independently requires effective view and representative evidence, never inquiry", () => {
  const f = { ...fields, capability: "confirm-quote", representative: true };
  assert.equal(crmGrant(2, 4, target, basis, f).capability, "confirm-quote");
  assert.throws(() => crmGrant(2, 4, target, basis, { ...f, representative: false }));
  assert.throws(() =>
    crmGrant(2, 4, target, { ...basis, capabilities: { view: false, confirm: false } }, f),
  );
  assert.throws(() =>
    crmGrant(
      2,
      4,
      { kind: "inquiry", id: 8 },
      { ...basis, crmSource: { ...basis.crmSource, target: { kind: "inquiry", id: 8 } } },
      f,
    ),
  );
});
test("IDs/evidence/body limits are validated before durable request creation", () => {
  assert.throws(() => crmGrant(0, 4, target, basis, fields));
  assert.throws(() => crmGrant(2, 2147483648, target, basis, fields));
  assert.throws(() => crmGrant(2, 4, target, basis, { ...fields, reason: "short" }));
  assert.throws(() =>
    crmGrant(2, 4, target, basis, {
      ...fields,
      reason: "\u0001".repeat(2000),
      evidence: "\u0001".repeat(2000),
    }),
  );
});

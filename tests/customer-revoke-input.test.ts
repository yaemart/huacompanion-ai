import assert from "node:assert/strict";
import test from "node:test";
import { revocation } from "../src/components/customer/revoke-input.ts";
const target = { kind: "service-case" as const, id: 8 };
const source = {
  grantID: 9,
  sourceID: 11,
  capability: "view",
  revision: 7,
  kind: "independent",
  revokedAt: null,
};
const basis = {
  revisions: { view: 7, confirm: 3 },
  capabilities: { view: true, confirm: true },
  activeSources: { view: 2, confirm: 4 },
  docs: [source],
};
const fields = {
  action: "revoke-source",
  capability: "view",
  sourceID: "11",
  reason: "Fictional explicit revocation",
  acknowledged: true,
};
test("source revocation preserves other sources using whole-target counts beyond this page", () => {
  const result = revocation(2, 4, target, basis, fields);
  assert.deepEqual(result, {
    input: {
      action: "revoke-source",
      expectedActorID: 2,
      customerID: 4,
      target,
      expected: { view: 7, confirm: 3 },
      capability: "view",
      sourceID: 11,
      reason: fields.reason,
    },
    expectedReceipt: { changedCount: 1, revisions: { view: 8, confirm: 3 } },
    removed: { view: 1, confirm: 0 },
    remaining: { view: true, confirm: true },
  });
  assert.equal("operationKey" in result.input, false);
});
test("last view cascades every confirm source; all-view revoke cannot be confused with one source", () => {
  const single = revocation(
    2,
    4,
    target,
    { ...basis, activeSources: { view: 1, confirm: 4 } },
    fields,
  );
  assert.deepEqual(single.removed, { view: 1, confirm: 4 });
  assert.deepEqual(single.expectedReceipt, { changedCount: 5, revisions: { view: 8, confirm: 4 } });
  assert.deepEqual(single.remaining, { view: false, confirm: false });
  const all = revocation(2, 4, target, basis, { ...fields, action: "revoke-capability" });
  assert.deepEqual(all.removed, { view: 2, confirm: 4 });
  assert.equal("sourceID" in all.input, false);
});
test("confirm revocation retains view and allows cleanup of orphaned confirm sources", () => {
  for (const view of [2, 0]) {
    const r = revocation(
      2,
      4,
      target,
      {
        ...basis,
        capabilities: { view: view > 0, confirm: view > 0 },
        activeSources: { view, confirm: 4 },
      },
      { ...fields, action: "revoke-capability", capability: "confirm-quote" },
    );
    assert.deepEqual(r.removed, { view: 0, confirm: 4 });
    assert.deepEqual(r.remaining, { view: view > 0, confirm: false });
  }
});
test("zero selection, acknowledgement, stale/revoked/foreign or absent source cannot create a command", () => {
  for (const bad of [
    { ...fields, action: "" },
    { ...fields, action: "grant" },
    { ...fields, capability: "" },
    { ...fields, acknowledged: false },
    { ...fields, sourceID: "12" },
    { ...fields, sourceID: "011" },
    { ...fields, reason: "short" },
    { ...fields, capability: "confirm-quote" },
  ])
    assert.throws(() => revocation(2, 4, target, basis, bad));
  for (const docs of [
    [],
    [{ ...source, revokedAt: "2026-01-01" }],
    [{ ...source, revision: 6 }],
    [{ ...source, kind: "unknown" }],
    [source, source],
  ]) {
    assert.throws(() => revocation(2, 4, target, { ...basis, docs }, fields));
  }
});
test("invalid counts, missing basis, inquiry confirmation and oversized IDs fail closed", () => {
  for (const raw of [
    undefined,
    {},
    { ...basis, activeSources: { view: -1, confirm: 4 } },
    { ...basis, activeSources: { view: 0, confirm: 4 } },
    { ...basis, activeSources: { view: 2.5, confirm: 4 } },
    { ...basis, activeSources: { view: 2, confirm: 4, other: 1 } },
  ])
    assert.throws(() => revocation(2, 4, target, raw, fields));
  assert.throws(() => revocation(2147483648, 4, target, basis, fields));
  assert.throws(() =>
    revocation(2, 4, { kind: "inquiry", id: 8 }, basis, {
      ...fields,
      action: "revoke-capability",
      capability: "confirm-quote",
    }),
  );
});

test("counts and effective capability disagreement cannot authorize an impact acknowledgement", () => {
  assert.throws(() =>
    revocation(2, 4, target, { ...basis, capabilities: { view: false, confirm: false } }, fields),
  );
  assert.throws(() =>
    revocation(2, 4, target, { ...basis, activeSources: { view: 2, confirm: 0 } }, fields),
  );
});

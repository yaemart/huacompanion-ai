import { primaryQuery } from "../src/lib/crm-primary-query.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { beijingInput, beijingUTC, primaryBaseline } from "../src/lib/crm-primary-control.ts";
test("primary date control converts Beijing wall time strictly without timezone or overflow guessing", () => {
  assert.equal(beijingUTC("2026-12-01T09:30"), "2026-12-01T01:30:00.000Z");
  assert.equal(beijingInput("2026-12-01T01:30:00Z"), "2026-12-01T09:30");
  for (const value of ["2026-02-30T10:00", "2026-12-01", "", "2026-12-01T25:01"])
    assert.throws(() => beijingUTC(value));
});
test("primary reads reject duplicate, arbitrary and invalid source identifiers", () => {
  assert.deepEqual(primaryQuery("http://local/api/crm?action=primaryFollowup&id=2"), {
    action: "primaryFollowup",
    id: 2,
  });
  for (const query of ["id=2&id=3", "id=0", "id=2&clientID=3", "id=NaN"])
    assert.throws(() => primaryQuery(`http://local/api/crm?action=primaryFollowup&${query}`));
});
test("primary success baseline updates only related persisted fields without replacing other edited fields", () => {
  const old = {
    name: "Saved",
    city: "Saved city",
    nextFollowUp: null,
    updatedAt: "old",
    followUps: [],
  };
  const next = primaryBaseline(old, {
    nextFollowUp: "next",
    legacyFollowUps: [{ body: "Real result" }],
    context: { kind: "inquiry", id: 2, updatedAt: "new" },
  });
  assert.deepEqual(next, {
    ...old,
    nextFollowUp: "next",
    updatedAt: "new",
    followUps: [{ body: "Real result" }],
  });
  assert.equal(old.updatedAt, "old");
});

test("reopened managed empty slot can arrange a new episode despite retained historical date", async () => {
  const { canArrangePrimary } = await import("../src/lib/crm-primary-control.ts");
  assert.equal(
    canArrangePrimary({
      state: "managed",
      currentTask: null,
      nextFollowUp: "2026-11-01T01:00:00Z",
    }),
    true,
  );
  assert.equal(
    canArrangePrimary({
      state: "unmapped",
      currentTask: null,
      nextFollowUp: "2026-11-01T01:00:00Z",
    }),
    false,
  );
  assert.equal(
    canArrangePrimary({ state: "blocked", currentTask: null, nextFollowUp: null }),
    false,
  );
});

test("blocked imports show the safe reason instead of a zero-change success", async () => {
  const { primaryImportMessage } = await import("../src/lib/crm-primary-control.ts");
  assert.match(
    primaryImportMessage({ issues: [{ inquiryID: 2, code: "delivery-recovery-required" }] }, 2) ??
      "",
    /阻断|核实/,
  );
  assert.equal(
    primaryImportMessage({ issues: [{ inquiryID: 3, code: "private-unknown" }] }, 2),
    null,
  );
});

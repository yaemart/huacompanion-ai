import { crmQuery } from "../src/lib/crm-http-query.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { summarizeFollowups } from "../src/lib/crm-followup-overview.ts";
import { followupOverviewURL, followupOverviewInput } from "../src/lib/crm-followup-query.ts";
const task = {
  state: "pending" as const,
  suspended: false,
  needsReview: false,
  needsAssignment: false,
  dueAt: "2026-12-01T16:00:00.000Z",
};
test("next executable deadline includes all items and respects Beijing day at +/-1ms", () => {
  const s = summarizeFollowups(
    [
      task,
      { ...task, dueAt: "2026-12-01T15:59:59.999Z" },
      { ...task, dueAt: "2026-12-01T16:00:00.001Z" },
    ],
    "2026-12-01T16:00:00.000Z",
  );
  assert.deepEqual(s, {
    pending: 3,
    primaryPending: 0,
    executable: 3,
    nextDueAt: "2026-12-01T15:59:59.999Z",
    remaining: 2,
    overdue: 1,
    dueToday: 2,
    needsReview: 0,
    needsAssignment: 0,
    suspended: 0,
  });
});
test("review and assignment prompts overlap; suspended and terminal items never supply actionable dates", () => {
  const s = summarizeFollowups(
    [
      { ...task, needsReview: true, needsAssignment: true },
      { ...task, suspended: true },
      { ...task, state: "completed" },
    ],
    "2026-12-02T16:00:00.000Z",
  );
  assert.deepEqual(s, {
    pending: 1,
    primaryPending: 0,
    executable: 0,
    nextDueAt: null,
    remaining: 0,
    overdue: 0,
    dueToday: 0,
    needsReview: 1,
    needsAssignment: 1,
    suspended: 1,
  });
  assert.throws(() =>
    summarizeFollowups([{ ...task, dueAt: "infinity" }], "2026-12-01T16:00:00.000Z"),
  );
});
test("composite queries keep work and followup filters independent and reject spoofed time, duplicate IDs and excessive pages", () => {
  const q = followupOverviewURL(
    "http://local/api/crm?action=followupClientList&work=active&followupState=overdue",
  );
  assert.deepEqual(followupOverviewInput(q), q);
  assert.deepEqual(
    crmQuery("http://local/api/crm?action=followupClientList&work=active&followupState=overdue"),
    q,
  );
  assert.equal(q.work, "active");
  assert.equal(q.followupState, "overdue");
  const d = followupOverviewURL(
    "http://local/api/crm?action=followupClientDetail&clientID=2&page=3&taskPage=2",
  );
  assert.equal(d.page, 3);
  assert.equal(d.taskPage, 2);
  for (const suffix of [
    "&asOf=2026-12-01",
    "&clientID=3",
    "&taskLimit=51",
    "&taskPage=0",
    "&unknown=1",
  ])
    assert.throws(() =>
      followupOverviewURL("http://local/api/crm?action=followupClientDetail&clientID=2" + suffix),
    );
});
test("review: suspended tasks are separate from active pending counts", () => {
  const result = summarizeFollowups(
    [
      {
        state: "pending",
        dueAt: "2026-12-01T00:00:00Z",
        suspended: true,
        needsReview: true,
        needsAssignment: true,
      },
    ],
    "2026-11-29T00:00:00Z",
  );
  assert.equal(result.pending, 0);
  assert.equal(result.suspended, 1);
});

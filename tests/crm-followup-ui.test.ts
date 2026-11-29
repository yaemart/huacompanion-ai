import test from "node:test";
import assert from "node:assert/strict";
import {
  followupTarget,
  confirmedFollowup,
  followupPayload,
  followupHref,
} from "../src/lib/crm-followup-ui.ts";
const task = {
  id: 9,
  revision: 2,
  slotRevision: 3,
  anchorKind: "inquiry",
  anchorID: 4,
  parentVersion: { kind: "inquiry", id: 4, updatedAt: "2026-11-29T00:00:00.000Z" },
  linkRevision: 5,
} as const;
test("C3 target carries dual-scope version only from client context", () => {
  assert.deepEqual(
    followupTarget(
      { kind: "inquiry", id: 4, updatedAt: task.parentVersion.updatedAt },
      task as never,
    ),
    { taskID: 9, expectedRevision: 2, expectedSlotRevision: 3 },
  );
  assert.deepEqual(followupTarget({ kind: "client", id: 1, revision: 1 }, task as never), {
    taskID: 9,
    expectedRevision: 2,
    expectedSlotRevision: 3,
    expectedInquiryUpdatedAt: task.parentVersion.updatedAt,
    expectedLinkRevision: 5,
  });
});
test("C3 receipt validates original operation and actual counts", () => {
  const original = { action: "completeFollowup", operationKey: "key", taskID: 9 };
  const receipt = {
    kind: "followup",
    operationKey: "key",
    tasks: [{ taskID: 9, revision: 3 }],
    eventIDs: [8],
    changedCount: 1,
  };
  assert.equal(confirmedFollowup(receipt, original), true);
  for (const bad of [
    { ...receipt, operationKey: "other" },
    { ...receipt, changedCount: 2 },
    { ...receipt, tasks: [] },
    { ...receipt, eventIDs: [] },
    { ...receipt, tasks: [{ taskID: 8, revision: 3 }] },
  ])
    assert.equal(confirmedFollowup(bad, original), false);
});
test("C3 completion requires explicit continuation and captures Beijing input", () => {
  const context = { kind: "client", id: 1, revision: 2 } as const;
  assert.throws(() => followupPayload(context, undefined, "completeFollowup", {}));
  const p = followupPayload(context, undefined, "createFollowup", {
    title: "联系",
    description: "",
    due: "2026-11-29T08:00",
    assigneeID: "2",
  });
  assert.equal(p.dueAt, "2026-11-29T00:00:00.000Z");
  assert.equal(followupHref("inquiry", 4), "/crm-center/followups?kind=inquiry&id=4");
});
test("C3 assignment mixed no-op receipt counts only actual changes", () => {
  const original = {
    action: "assignFollowups",
    operationKey: "key",
    tasks: [{ taskID: 9 }, { taskID: 10 }],
  };
  const receipt = {
    kind: "followup",
    operationKey: "key",
    tasks: [{ taskID: 10, revision: 3 }],
    eventIDs: [8],
    changedCount: 1,
  };
  assert.equal(confirmedFollowup(receipt, original), true);
  assert.equal(
    confirmedFollowup({ ...receipt, tasks: [{ taskID: 11, revision: 3 }] }, original),
    false,
  );
});
test("C3 restored journal fails closed for malformed records and preserves exact payload", async () => {
  const { restoreCrmJournal } = await import("../src/lib/crm-write-journal.ts");
  const payload =
    '{"action":"createFollowup", "operationKey":"990c7120-ed25-4fa5-9272-ae61d1418c12"}';
  assert.equal(
    restoreCrmJournal(JSON.stringify({ payload, origin: "/crm-center" })).operation.payload,
    payload,
  );
  for (const value of [
    "{",
    JSON.stringify({ payload: "{}", origin: "/crm-center" }),
    JSON.stringify({ payload, origin: "https://example.invalid" }),
  ])
    assert.throws(() => restoreCrmJournal(value));
});
test("review: equivalent entry URLs restore exact journal payload", async () => {
  const { restoreCrmJournal } = await import("../src/lib/crm-write-journal.ts");
  const payload = JSON.stringify({
    action: "createFollowup",
    operationKey: "990c7120-ed25-4fa5-9272-ae61d1418c12",
  });
  for (const origin of ["/crm-center?from=admin", "/crm-center/followups?id=4&kind=inquiry"]) {
    const restored = restoreCrmJournal(JSON.stringify({ payload, origin }));
    assert.equal(restored.operation.payload, payload);
  }
});
test("review: current summary and primary outcome distinguish extra work", async () => {
  const { followupOutcome } = await import("../src/lib/crm-followup-ui.ts");
  assert.match(
    followupOutcome({ pending: 22, nextDueAt: "2026-12-01T00:00:00Z", primaryPending: 0 }),
    /22.*未安排下一主跟进/,
  );
});

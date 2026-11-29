import { summarizeFollowups } from "../src/lib/crm-followup-overview.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {
  toggleFollowupSelection,
  captureFollowupAssignment,
} from "../src/lib/crm-followup-selection.ts";
import type { FollowupPage, FollowupItem } from "../src/lib/crm-followups.ts";
const task = (id: number, revision = 1): FollowupItem => ({
  id,
  revision,
  anchorKind: "client",
  anchorID: 1,
  type: "adhoc",
  reference: `F-${id}`,
  title: "Fictional",
  description: "",
  parentVersion: { kind: "client", id: 1, revision: 1 },
  dueAt: "2026-12-01T00:00:00Z",
  state: "pending",
  assigneeID: 2,
  effectiveAssigneeID: 3,
  needsAssignment: true,
  needsReview: false,
  suspended: false,
  overdue: false,
  dueToday: false,
  canExecute: false,
  canAssign: true,
  canManage: true,
  canCorrect: false,
});
const page: FollowupPage = {
  summary: summarizeFollowups([task(1)], "2026-11-29T00:00:00Z"),
  primaryState: "multiple",
  viewerID: 8,
  asOf: "2026-11-29T00:00:00Z",
  context: { kind: "client", id: 1, revision: 1 },
  canManage: true,
  canCreate: true,
  createAssigneeID: 3,
  items: [task(1)],
  total: 1,
  page: 1,
  limit: 20,
};
test("C3 explicit selection starts empty and freezes original versions across pages", () => {
  const empty = { context: page.context, items: [] };
  assert.throws(() => captureFollowupAssignment(empty));
  const selected = toggleFollowupSelection(empty, page, task(1));
  const reread = { ...page, context: { ...page.context, revision: 8 } } as FollowupPage;
  assert.deepEqual(captureFollowupAssignment(selected).context, {
    kind: "client",
    id: 1,
    revision: 1,
  });
  assert.equal(captureFollowupAssignment(selected).tasks[0].expectedRevision, 1);
  assert.throws(() => toggleFollowupSelection(selected, reread, task(2)));
  assert.equal(toggleFollowupSelection(selected, reread, task(1, 9)).items.length, 0);
});
test("C3 assignment bound and current effective owner must match", () => {
  let s = { context: page.context, items: [] as FollowupItem[] };
  for (let id = 1; id <= 20; id++) s = toggleFollowupSelection(s, page, task(id));
  assert.throws(() => toggleFollowupSelection(s, page, task(21)));
  assert.throws(() =>
    toggleFollowupSelection({ ...s, items: [task(1)] }, page, {
      ...task(2),
      effectiveAssigneeID: 4,
    }),
  );
  assert.throws(() =>
    toggleFollowupSelection({ context: page.context, items: [] }, page, {
      ...task(2),
      canAssign: false,
    }),
  );
  assert.equal(captureFollowupAssignment(s).assigneeID, 3);
});

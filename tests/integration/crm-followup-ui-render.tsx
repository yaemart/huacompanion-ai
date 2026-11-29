import { summarizeFollowups } from "../../src/lib/crm-followup-overview";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { FollowupPanel } from "../../src/components/crm/FollowupPanel";
import { FollowupForm } from "../../src/components/crm/FollowupForm";
import type { FollowupPage, FollowupItem } from "../../src/lib/crm-followups";
const task: FollowupItem = {
  id: 1,
  reference: "F-1",
  type: "adhoc",
  anchorKind: "inquiry",
  anchorID: 2,
  parentVersion: { kind: "inquiry", id: 2, updatedAt: "2026-11-29T00:00:00.000Z" },
  title: "<script>fictional</script>",
  description: "只读说明",
  assigneeID: 1,
  dueAt: "2026-11-29T00:00:00.000Z",
  state: "pending",
  revision: 1,
  needsReview: false,
  needsAssignment: false,
  suspended: false,
  overdue: false,
  dueToday: true,
  effectiveAssigneeID: 1,
  canExecute: true,
  canManage: false,
  canAssign: false,
  canCorrect: false,
};
const data: FollowupPage = {
  summary: summarizeFollowups([task], task.dueAt),
  primaryState: "legacy",
  viewerID: 1,
  canManage: false,
  canCreate: true,
  createAssigneeID: 1,
  asOf: task.dueAt,
  context: task.parentVersion,
  items: [task],
  total: 1,
  page: 1,
  limit: 20,
};
const render = (d: FollowupPage) =>
  renderToStaticMarkup(
    <FollowupPanel
      data={d}
      disabled={false}
      onEdit={() => {}}
      onPage={() => {}}
      onError={() => {}}
    />,
  );
const html = render(data);
assert.match(html, /完成/);
assert.match(html, /改期/);
assert.match(html, /&lt;script&gt;/);
assert.doesNotMatch(html, /<script>/);
assert.match(render({ ...data, items: [], total: 0 }), /暂无跟进事项/);
assert.doesNotMatch(
  render({
    ...data,
    items: [{ ...task, state: "completed", canExecute: false, canCorrect: true }],
  }),
  />改期</,
);
assert.match(
  render({
    ...data,
    items: [{ ...task, state: "completed", canExecute: false, canCorrect: true }],
  }),
  /追加更正/,
);
assert.match(render({ ...data, items: [{ ...task, needsReview: true }] }), /确认核对/);
assert.doesNotMatch(render({ ...data, items: [{ ...task, needsReview: true }] }), />完成</);
for (const state of ["completed", "canceled"] as const) {
  const terminalHTML = render({
    ...data,
    items: [{ ...task, state, needsAssignment: true, canExecute: false }],
  });
  assert.doesNotMatch(terminalHTML, /待分派，与当前原业务负责人不一致/);
  assert.match(terminalHTML, /执行人编号：1/);
}
assert.match(
  render({ ...data, items: [{ ...task, needsAssignment: true }] }),
  /待分派，与当前原业务负责人不一致/,
);
const form = renderToStaticMarkup(
  <FollowupForm
    edit={{ action: "completeFollowup", title: "完成", context: data.context, task, page: data }}
    locked={false}
    onSubmit={() => {}}
    onCancel={() => {}}
  />,
);
assert.match(form, /新建下一步/);
assert.match(form, /引用同一业务已有待办/);
assert.match(form, /结束并说明原因/);
assert.match(form, /请选择，不默认结束/);
assert.match(form, /本次结果/);
const frozen = renderToStaticMarkup(
  <FollowupForm
    edit={{ action: "postponeFollowup", title: "改期", context: data.context, task, page: data }}
    locked
    onSubmit={() => {}}
    onCancel={() => {}}
  />,
);
assert.match(frozen, /<fieldset disabled/);
assert.match(frozen, /北京时间 UTC\+8/);
assert.match(frozen, /minLength="10"/i);
console.log(
  "PASS C3 rendering: safe text, explicit continuation, pending/review/terminal actions and unknown freeze",
);

const { FollowupAssignments } = await import("../../src/components/crm/FollowupAssignments");
const selection = renderToStaticMarkup(
  <FollowupAssignments
    disabled={false}
    onClear={() => {}}
    onSubmit={() => {}}
    onError={() => {}}
  />,
);
assert.match(selection, /已选择 0/);
assert.doesNotMatch(selection, /确认分派所选事项/);
assert.match(selection, /两次独立操作/);
const managerHTML = render({
  ...data,
  canManage: true,
  items: [{ ...task, canExecute: false, canManage: true, canAssign: true }],
});
assert.doesNotMatch(managerHTML, />完成</);
assert.doesNotMatch(managerHTML, />改期</);
assert.match(managerHTML, /管理备注/);
const { CustomerOverview } = await import("../../src/components/crm/CustomerOverview");
const { overview } = await import("../helpers/crm-view-fixtures");
const detail = renderToStaticMarkup(
  <CustomerOverview
    data={{
      ...overview,
      followupSummary: {
        pending: 22,
        primaryPending: 0,
        executable: 22,
        nextDueAt: "2026-12-03T01:00:00Z",
        remaining: 21,
        overdue: 0,
        dueToday: 0,
        needsReview: 0,
        needsAssignment: 0,
        suspended: 0,
      },
    }}
    disabled={false}
    onPage={() => {}}
  />,
);
assert.match(detail, /最早可执行跟进/);
assert.match(detail, /可见待办.*22/);
assert.match(detail, /旧咨询主日期/);
const { FollowupOverflow } = await import("../../src/components/admin/FollowupOverflow");
const overflow = renderToStaticMarkup(<FollowupOverflow hasMore />);
assert.match(overflow, /href="\/crm-center"/);
assert.doesNotMatch(overflow, /href="\/crm"/);

import type { FollowupContext, FollowupItem, FollowupPage } from "./crm-followups";
import { followupTarget } from "./crm-followup-ui.ts";
export interface FollowupSelection {
  context: FollowupContext;
  items: FollowupItem[];
}
export function toggleFollowupSelection(
  selection: FollowupSelection | undefined,
  page: FollowupPage,
  task: FollowupItem,
): FollowupSelection {
  const current = selection ?? { context: page.context, items: [] };
  if (current.items.some((t) => t.id === task.id))
    return { ...current, items: current.items.filter((t) => t.id !== task.id) };
  if (
    !page.canManage ||
    !task.canAssign ||
    !task.effectiveAssigneeID ||
    task.state !== "pending" ||
    task.suspended
  )
    throw new Error("事项当前不能分派，请先核对原业务负责人。");
  if (current.items.length >= 20) throw new Error("一次最多选择20项");
  if (
    current.items.length &&
    (JSON.stringify(current.context) !== JSON.stringify(page.context) ||
      current.items[0].effectiveAssigneeID !== task.effectiveAssigneeID)
  )
    throw new Error("所选原版本或执行人不一致，请取消选择并重新核对；不同业务负责人分开分派。");
  return {
    context: structuredClone(current.items.length ? current.context : page.context),
    items: [...current.items, structuredClone(task)],
  };
}
export function captureFollowupAssignment(selection: FollowupSelection) {
  if (!selection.items.length || selection.items.length > 20) throw new Error("请显式选择1至20项");
  const assigneeID = selection.items[0].effectiveAssigneeID;
  if (!assigneeID || selection.items.some((t) => t.effectiveAssigneeID !== assigneeID))
    throw new Error("请先核对当前原业务负责人");
  return {
    action: "assignFollowups",
    context: selection.context,
    assigneeID,
    tasks: selection.items.map((t) => followupTarget(selection.context, t)),
  };
}

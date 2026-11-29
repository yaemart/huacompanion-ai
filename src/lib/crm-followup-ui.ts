import type { FollowupContext, FollowupItem, FollowupReceipt } from "./crm-followups";
import { beijingUTC } from "./crm-primary-control.ts";
export function followupHref(kind: "client" | "inquiry", id: number) {
  return `/crm-center/followups?kind=${kind}&id=${id}`;
}
export function followupTarget(context: FollowupContext, task: FollowupItem) {
  return {
    taskID: task.id,
    expectedRevision: task.revision,
    ...(task.slotRevision === undefined ? {} : { expectedSlotRevision: task.slotRevision }),
    ...(context.kind === "client" && task.anchorKind === "inquiry"
      ? {
          expectedInquiryUpdatedAt:
            task.parentVersion.kind === "inquiry" ? task.parentVersion.updatedAt : undefined,
          expectedLinkRevision: task.linkRevision,
        }
      : {}),
  };
}
const positive = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
export function confirmedFollowup(
  value: unknown,
  original: Record<string, unknown>,
): value is FollowupReceipt {
  if (!value || typeof value !== "object") return false;
  const v = value as FollowupReceipt;
  if (
    v.kind !== "followup" ||
    v.operationKey !== original.operationKey ||
    !positive(v.changedCount) ||
    !Array.isArray(v.tasks) ||
    v.tasks.length !== v.changedCount ||
    !Array.isArray(v.eventIDs) ||
    !v.eventIDs.length ||
    !v.eventIDs.every(positive)
  )
    return false;
  if (
    !v.tasks.every(
      (t) =>
        positive(t.taskID) &&
        positive(t.revision) &&
        (t.slotRevision === undefined || positive(t.slotRevision)),
    ) ||
    new Set(v.tasks.map((t) => t.taskID)).size !== v.tasks.length
  )
    return false;
  if (positive(original.taskID) && !v.tasks.some((t) => t.taskID === original.taskID)) return false;
  if (
    Array.isArray(original.tasks) &&
    !v.tasks.every((t) =>
      (original.tasks as { taskID: number }[]).some((r) => r.taskID === t.taskID),
    )
  )
    return false;
  return true;
}
export function followupPayload(
  context: FollowupContext,
  task: FollowupItem | undefined,
  action: string,
  values: Record<string, string>,
  existing?: FollowupItem,
): Record<string, unknown> {
  const base = { action, context, ...(task ? followupTarget(context, task) : {}) };
  const draft = () => ({
    title: values.title,
    description: values.description || "",
    dueAt: beijingUTC(values.due),
    assigneeID: values.assigneeID ? Number(values.assigneeID) : null,
  });
  const management = values.management === "true";
  if (action === "createFollowup") return { ...base, ...draft() };
  if (!task) throw new Error("请重新读取原事项版本");
  if (action === "completeFollowup") {
    const continuation =
      values.continuation === "end"
        ? { kind: "end", reason: values.reason }
        : values.continuation === "create"
          ? { kind: "create", ...draft() }
          : values.continuation === "existing" && existing
            ? { kind: "existing", ...followupTarget(context, existing) }
            : undefined;
    if (!continuation) throw new Error("请选择完成后的下一步");
    return { ...base, body: values.body, continuation };
  }
  if (action === "postponeFollowup")
    return { ...base, dueAt: beijingUTC(values.due), reason: values.reason };
  if (action === "appendFollowupNote") return { ...base, body: values.body, management };
  if (action === "cancelFollowup") return { ...base, reason: values.reason, management };
  if (action === "correctFollowup")
    return { ...base, body: values.body, reason: values.reason, management };
  if (action === "confirmFollowupReview" || action === "confirmLegacyFollowup") return base;
  throw new Error("不支持此操作");
}
export function mergeContinuationPage(
  previous: FollowupItem[],
  next: FollowupItem[],
  selectedID: number,
) {
  const items = new Map(previous.map((t) => [t.id, t]));
  for (const task of next)
    if (task.id !== selectedID || !items.has(task.id)) items.set(task.id, structuredClone(task));
  return Array.from(items.values());
}
export function followupOutcome(
  summary: Pick<
    import("./crm-followup-overview").FollowupSummary,
    "pending" | "nextDueAt" | "primaryPending"
  >,
  primaryState?: import("./crm-followups").FollowupPage["primaryState"],
) {
  const primary =
    primaryState === "legacy"
      ? "旧主来源尚未接管，请到原咨询核对旧日期"
      : summary.primaryPending
        ? `可见主事项 ${summary.primaryPending} 项`
        : summary.pending
          ? "仍有附加事项，但当前事项记录未安排下一主跟进"
          : "当前事项记录未安排下一主跟进";
  return `可见待办 ${summary.pending} 项；${primary}。`;
}

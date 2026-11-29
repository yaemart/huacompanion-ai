import { CrmError, crmID } from "./crm.ts";
import { overviewInput, type OverviewQuery } from "./crm-overview.ts";
import { followupStates, type FollowupStateFilter } from "./crm-followup-overview.ts";
export const followupOverviewActions = ["followupClientList", "followupClientDetail"] as const;
export type FollowupOverviewQuery = Omit<OverviewQuery, "action"> & {
  action: (typeof followupOverviewActions)[number];
  followupState?: FollowupStateFilter;
  taskPage?: number;
  taskLimit?: number;
};
export function followupOverviewInput(raw: unknown): FollowupOverviewQuery {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new CrmError("跟进查询无效");
  const i = raw as Record<string, unknown>;
  if (!followupOverviewActions.includes(i.action as FollowupOverviewQuery["action"]))
    throw new CrmError("跟进查询无效");
  const { action, followupState, taskPage, taskLimit, ...rest } = i;
  const detail = action === "followupClientDetail";
  if (
    (detail && followupState !== undefined) ||
    (!detail && (taskPage !== undefined || taskLimit !== undefined))
  )
    throw new CrmError("跟进查询字段无效");
  if (followupState !== undefined && !followupStates.includes(followupState as FollowupStateFilter))
    throw new CrmError("跟进筛选无效");
  const base = overviewInput({ ...rest, action: detail ? "overview" : "overviewList" });
  const tp = taskPage === undefined ? 1 : crmID(taskPage),
    tl = taskLimit === undefined ? 20 : crmID(taskLimit);
  if (tp > 100000 || tl > 50) throw new CrmError("事项分页超出范围");
  return {
    ...base,
    action: action as FollowupOverviewQuery["action"],
    ...(detail ? { taskPage: tp, taskLimit: tl } : {}),
    ...(followupState === undefined ? {} : { followupState: followupState as FollowupStateFilter }),
  };
}
export function followupOverviewURL(url: string) {
  const out: Record<string, unknown> = {};
  for (const [key, value] of new URL(url).searchParams) {
    if (Object.hasOwn(out, key)) throw new CrmError("查询参数重复");
    if (["page", "limit", "taskPage", "taskLimit", "clientID", "teamID"].includes(key)) {
      if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
        throw new CrmError("查询编号无效");
      Object.defineProperty(out, key, { value: Number(value), enumerable: true });
    } else Object.defineProperty(out, key, { value, enumerable: true });
  }
  return followupOverviewInput(out);
}

import { followupOverviewURL, followupOverviewActions } from "./crm-followup-query.ts";
import { primaryQuery } from "./crm-primary-query.ts";
import { parseFollowupQuery } from "./crm-followups.ts";
import { assignmentActions, parseAssignmentURL, type AssignmentQuery } from "./crm-assignments.ts";
import { overviewActions, parseCrmOverviewQuery, type OverviewQuery } from "./crm-overview.ts";
import { CrmError } from "./crm.ts";
export function crmQuery(url: string) {
  const q = new URL(url).searchParams;
  if (q.get("action") === "followupAssignmentQueue") {
    const keys = new Set<string>();
    for (const [k, v] of q) {
      if (
        keys.has(k) ||
        !["action", "page", "limit"].includes(k) ||
        (k !== "action" && !/^[1-9]\d*$/.test(v))
      )
        throw new CrmError("事项队列参数无效");
      keys.add(k);
    }
    const page = Number(q.get("page") ?? 1),
      limit = Number(q.get("limit") ?? 20);
    if (!Number.isSafeInteger(page) || page > 100000 || !Number.isSafeInteger(limit) || limit > 50)
      throw new CrmError("分页超出范围");
    return { action: "followupAssignmentQueue" as const, page, limit };
  }
  if (followupOverviewActions.includes(q.get("action") as (typeof followupOverviewActions)[number]))
    return followupOverviewURL(url);
  if (["primaryFollowup", "preflightFollowupImport"].includes(q.get("action") ?? ""))
    return primaryQuery(url);
  if (["followupList", "followupEvents"].includes(q.get("action") ?? ""))
    return parseFollowupQuery(url);
  if (assignmentActions.includes(q.get("action") as AssignmentQuery["action"]))
    return parseAssignmentURL(url);
  if (overviewActions.includes(q.get("action") as OverviewQuery["action"]))
    return parseCrmOverviewQuery(url);
  const result: Record<string, unknown> = {};
  for (const [key, value] of q) {
    if (key in result || !["action", "clientID", "page", "limit", "q", "status"].includes(key))
      throw new CrmError("查询参数无效");
    if (["clientID", "page", "limit"].includes(key)) {
      if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value)))
        throw new CrmError("查询编号无效");
      result[key] = Number(value);
    } else result[key] = value;
  }
  return result;
}

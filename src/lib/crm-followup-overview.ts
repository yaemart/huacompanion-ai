import type { ClientRow, OverviewDetail, OverviewPage } from "./crm-overview";
import type { FollowupItem, FollowupPage } from "./crm-followups";
export const followupStates = [
  "pending",
  "dueToday",
  "overdue",
  "needsReview",
  "needsAssignment",
  "suspended",
  "none",
] as const;
export type FollowupStateFilter = (typeof followupStates)[number];
export interface FollowupSummary {
  pending: number;
  primaryPending: number;
  executable: number;
  nextDueAt: string | null;
  remaining: number;
  overdue: number;
  dueToday: number;
  needsReview: number;
  needsAssignment: number;
  suspended: number;
}
export type FollowupClientRow = ClientRow & { followupSummary: FollowupSummary };
export type FollowupClientPage = OverviewPage<FollowupClientRow>;
export interface FollowupClientDetail extends OverviewDetail {
  asOf: string;
  followupSummary: FollowupSummary;
  followups: FollowupPage;
}
type SummaryItem = Pick<
  FollowupItem,
  "state" | "suspended" | "needsReview" | "needsAssignment" | "dueAt"
> & { type?: FollowupItem["type"] };
export function summarizeFollowups(items: SummaryItem[], asOf: string): FollowupSummary {
  const now = Date.parse(asOf);
  if (!Number.isFinite(now)) throw Error("跟进统计时间异常");
  const start = Math.floor((now + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000;
  const result: FollowupSummary = {
    pending: 0,
    primaryPending: 0,
    executable: 0,
    nextDueAt: null,
    remaining: 0,
    overdue: 0,
    dueToday: 0,
    needsReview: 0,
    needsAssignment: 0,
    suspended: 0,
  };
  for (const task of items) {
    const due = Date.parse(task.dueAt);
    if (!Number.isFinite(due)) throw Error("跟进截止资料异常");
    if (task.state !== "pending") continue;
    if (task.suspended) {
      result.suspended++;
      continue;
    }
    result.pending++;
    if (task.type === "primary") result.primaryPending++;
    if (task.needsReview) result.needsReview++;
    if (task.needsAssignment) result.needsAssignment++;
    if (task.needsReview || task.needsAssignment) continue;
    result.executable++;
    if (result.nextDueAt === null || due < Date.parse(result.nextDueAt))
      result.nextDueAt = new Date(due).toISOString();
    if (due < now) result.overdue++;
    if (due >= start && due < start + 86400000) result.dueToday++;
  }
  result.remaining = Math.max(0, result.executable - 1);
  return result;
}

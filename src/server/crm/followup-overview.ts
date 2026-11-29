import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import { CrmError } from "../../lib/crm";
import { followupOverviewInput, type FollowupOverviewQuery } from "../../lib/crm-followup-query";
import {
  summarizeFollowups,
  type FollowupSummary,
  type FollowupClientPage,
  type FollowupClientDetail,
} from "../../lib/crm-followup-overview";
import type { FollowupItem } from "../../lib/crm-followups";
import {
  overviewInput,
  type OverviewQuery,
  type OverviewPage,
  type ClientRow,
  type OverviewDetail,
} from "../../lib/crm-overview";
import type { CrmActor } from "./access";
import { crmOverviewWithinTransaction } from "./overview";
import { rows, scopeSQL, ownerColumns, integer, time } from "./overview-query";
import { followupReadTransaction, followupListWithinTransaction } from "./followup-read";
type SummaryItem = Pick<
  FollowupItem,
  "state" | "suspended" | "needsReview" | "needsAssignment" | "dueAt"
>;
async function summaries(
  p: Payload,
  actor: CrmActor,
  req: Partial<PayloadRequest>,
  asOf: string,
  clientID?: number,
) {
  const selected = clientID === undefined ? sql`true` : sql`c.id=${clientID}`;
  const records = await rows(
    p,
    req,
    sql`SELECT c.id AS customer_id,f.id,f.state,f.due_at,f.needs_review,
    f.assignee_id,c.owner_id,${ownerColumns("c")},c.status='archived' AS suspended,
    (NOT isfinite(f.due_at) OR f.revision<1 OR f.type='primary') AS bad
    FROM crm_followups f JOIN crm_clients c ON c.id=f.client_id
    LEFT JOIN staff o ON o.id=c.owner_id
    WHERE f.anchor_kind='client' AND ${scopeSQL("c", actor)} AND ${selected}
    UNION ALL
    SELECT c.id AS customer_id,f.id,f.state,f.due_at,f.needs_review,
    f.assignee_id,q.owner_id,${ownerColumns("q")},
    (c.status='archived' OR q.status='closed' OR q.coordination_stage='closed') AS suspended,
    (NOT isfinite(f.due_at) OR f.revision<1 OR q.team_id IS DISTINCT FROM c.team_id OR
      (f.type='primary' AND (s.id IS NULL OR s.cutover_state<>'managed' OR
        (f.state='pending' AND (s.current_task_id IS DISTINCT FROM f.id OR q.next_follow_up IS DISTINCT FROM f.due_at))))) AS bad
    FROM crm_followups f JOIN inquiries q ON q.id=f.inquiry_id
    JOIN crm_inquiry_links l ON l.inquiry_id=q.id AND l.active=true
    JOIN crm_clients c ON c.id=l.client_id LEFT JOIN staff o ON o.id=q.owner_id
    LEFT JOIN crm_followup_slots s ON s.inquiry_id=q.id
    WHERE f.anchor_kind='inquiry' AND ${scopeSQL("c", actor)} AND ${scopeSQL("q", actor)} AND ${selected}`,
  );
  const groups = new Map<number, SummaryItem[]>();
  for (const r of records) {
    if (r.bad || !["pending", "completed", "canceled"].includes(String(r.state)))
      throw new CrmError("跟进来源资料异常，请管理员核对", 503);
    const id = integer(r.customer_id),
      items = groups.get(id) ?? [];
    items.push({
      state: r.state as FollowupItem["state"],
      dueAt: time(r.due_at),
      suspended: r.suspended === true,
      needsReview: r.needs_review === true,
      needsAssignment:
        r.owner_state !== "valid" ||
        r.assignee_id == null ||
        Number(r.assignee_id) !== Number(r.owner_id),
    });
    groups.set(id, items);
  }
  return new Map(Array.from(groups, ([id, items]) => [id, summarizeFollowups(items, asOf)]));
}
function legacy(i: FollowupOverviewQuery): OverviewQuery {
  const out: Record<string, unknown> = {
    ...i,
    action: i.action === "followupClientDetail" ? "overview" : "overviewList",
  };
  delete out.followupState;
  delete out.taskPage;
  delete out.taskLimit;
  return overviewInput(out);
}
const empty = (asOf: string) => summarizeFollowups([], asOf);
function matches(summary: FollowupSummary, state: FollowupOverviewQuery["followupState"]) {
  return state === undefined || (state === "none" ? summary.pending === 0 : summary[state] > 0);
}
export async function followupClientList(
  p: Payload,
  user: CrmActor,
  raw: unknown,
  clock = Date.now,
): Promise<FollowupClientPage> {
  const input = followupOverviewInput(raw);
  if (input.action !== "followupClientList") throw new CrmError("请选择客户列表查询");
  return followupReadTransaction(p, user, async (actor, req) => {
    const asOf = new Date(clock()).toISOString();
    const summary = await summaries(p, actor, req, asOf);
    let ids: number[] | undefined;
    if (input.followupState) {
      if (input.followupState === "none") {
        const clients = await rows(
          p,
          req,
          sql`SELECT c.id FROM crm_clients c WHERE ${scopeSQL("c", actor)}`,
        );
        ids = clients
          .map((c) => integer(c.id))
          .filter((id) => matches(summary.get(id) ?? empty(asOf), input.followupState));
      } else
        ids = Array.from(summary)
          .filter(([, s]) => matches(s, input.followupState))
          .map(([id]) => id);
    }
    const base = (await crmOverviewWithinTransaction(
      p,
      actor,
      legacy(input),
      req,
      asOf,
      ids,
    )) as OverviewPage<ClientRow>;
    return {
      ...base,
      items: base.items.map((c) => ({ ...c, followupSummary: summary.get(c.id) ?? empty(asOf) })),
    };
  });
}
export async function followupClientDetail(
  p: Payload,
  user: CrmActor,
  raw: unknown,
  clock = Date.now,
): Promise<FollowupClientDetail> {
  const input = followupOverviewInput(raw);
  if (input.action !== "followupClientDetail") throw new CrmError("请选择客户详情查询");
  return followupReadTransaction(p, user, async (actor, req) => {
    const asOf = new Date(clock()).toISOString();
    const base = (await crmOverviewWithinTransaction(
      p,
      actor,
      legacy(input),
      req,
      asOf,
    )) as OverviewDetail;
    const summary = await summaries(p, actor, req, asOf, base.client.id);
    const followups = await followupListWithinTransaction(
      p,
      actor,
      { kind: "client", id: base.client.id },
      req,
      asOf,
      input.taskPage,
      input.taskLimit,
    );
    return {
      ...base,
      asOf,
      followupSummary: summary.get(base.client.id) ?? empty(asOf),
      followups,
    };
  });
}

import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import { CrmError } from "../../lib/crm";
import { overviewDay, type OverviewQuery } from "../../lib/crm-overview";
import type { FollowupSummary } from "../../lib/crm-followup-overview";
import type { CrmActor } from "./access";
import {
  rows,
  scopeSQL,
  ownerColumns,
  clientFilters,
  overviewCTE,
  integer,
  time,
  type Statement,
} from "./overview-query";
function primaryBad() {
  return sql`(f.type='primary' AND (s.id IS NULL OR s.cutover_state IS DISTINCT FROM 'managed' OR
    (f.state='pending' AND (s.current_task_id IS DISTINCT FROM f.id OR q.next_follow_up IS DISTINCT FROM f.due_at))))`;
}
function inquiryTasks(actor: CrmActor, client: boolean) {
  return sql`SELECT ${client ? sql`c.id` : sql`q.id`} AS customer_id,f.state,f.type,f.due_at,f.needs_review,f.assignee_id,q.owner_id,${ownerColumns("q")},
 (${client ? sql`c.status='archived' OR` : sql``} q.status='closed' OR q.coordination_stage IS NOT DISTINCT FROM 'closed') AS suspended,
 (NOT isfinite(f.due_at) OR f.revision<1 OR ${client ? sql`q.team_id IS DISTINCT FROM c.team_id OR` : sql``} ${primaryBad()}) AS bad
 FROM crm_followups f JOIN inquiries q ON q.id=f.inquiry_id
 ${client ? sql`JOIN crm_inquiry_links l ON l.inquiry_id=q.id AND l.active=true JOIN crm_clients c ON c.id=l.client_id JOIN candidates selected ON selected.id=c.id` : sql``}
 LEFT JOIN staff o ON o.id=q.owner_id LEFT JOIN crm_followup_slots s ON s.inquiry_id=q.id
 WHERE f.anchor_kind='inquiry' AND ${scopeSQL("q", actor)}`;
}
async function aggregate(p: Payload, req: Partial<PayloadRequest>, base: Statement, asOf: string) {
  const day = overviewDay(asOf);
  const result = await rows(
    p,
    req,
    sql`${base}, eligible AS (
 SELECT *,state='pending' AND NOT suspended AS active,
 state='pending' AND NOT suspended AND NOT needs_review AND owner_state='valid' AND assignee_id=owner_id AS executable
 FROM task_rows), metrics AS (
 SELECT customer_id,bool_or(bad) AS bad,
 count(*) FILTER(WHERE active)::integer AS pending,
 count(*) FILTER(WHERE active AND type='primary')::integer AS primary_pending,
 count(*) FILTER(WHERE state='pending' AND suspended)::integer AS suspended,
 count(*) FILTER(WHERE active AND needs_review)::integer AS review,
 count(*) FILTER(WHERE active AND (owner_state<>'valid' OR assignee_id IS DISTINCT FROM owner_id))::integer AS assignment,
 count(*) FILTER(WHERE executable)::integer AS executable,
 min(due_at) FILTER(WHERE executable) AS next_due,
 count(*) FILTER(WHERE executable AND due_at<${asOf}::timestamptz)::integer AS overdue,
 count(*) FILTER(WHERE executable AND due_at>=${day.start}::timestamptz AND due_at<${day.end}::timestamptz)::integer AS today
 FROM eligible GROUP BY customer_id)
 SELECT selected.id,m.* FROM candidates selected LEFT JOIN metrics m ON m.customer_id=selected.id ORDER BY selected.id`,
  );
  return new Map(
    result.map((r) => {
      if (r.bad) throw new CrmError("跟进来源资料异常，请管理员核对", 503);
      const executable = integer(r.executable ?? 0, 0);
      const summary: FollowupSummary = {
        pending: integer(r.pending ?? 0, 0),
        primaryPending: integer(r.primary_pending ?? 0, 0),
        executable,
        nextDueAt: r.next_due == null ? null : time(r.next_due),
        remaining: Math.max(executable - 1, 0),
        overdue: integer(r.overdue ?? 0, 0),
        dueToday: integer(r.today ?? 0, 0),
        needsReview: integer(r.review ?? 0, 0),
        needsAssignment: integer(r.assignment ?? 0, 0),
        suspended: integer(r.suspended ?? 0, 0),
      };
      return [integer(r.id), summary] as const;
    }),
  );
}
export function clientFollowupSummaries(
  p: Payload,
  actor: CrmActor,
  req: Partial<PayloadRequest>,
  asOf: string,
  input?: OverviewQuery,
  clientID?: number,
) {
  const candidates = input
    ? sql`${overviewCTE(actor, asOf)}, base_clients AS (
 SELECT c.id,${ownerColumns("c")} FROM crm_clients c LEFT JOIN staff o ON o.id=c.owner_id LEFT JOIN stats st ON st.client_id=c.id WHERE ${clientFilters(actor, input)}),
 candidates AS (SELECT id FROM base_clients WHERE ${input.owner === "unassigned" ? sql`owner_state<>'valid'` : sql`true`})`
    : sql`WITH candidates AS (SELECT c.id FROM crm_clients c WHERE ${scopeSQL("c", actor)} AND c.id=${clientID})`;
  return aggregate(
    p,
    req,
    sql`${candidates},task_rows AS (
 SELECT c.id AS customer_id,f.state,f.type,f.due_at,f.needs_review,f.assignee_id,c.owner_id,${ownerColumns("c")},c.status='archived' AS suspended,
 (NOT isfinite(f.due_at) OR f.revision<1 OR f.type='primary') AS bad
 FROM crm_followups f JOIN crm_clients c ON c.id=f.client_id JOIN candidates selected ON selected.id=c.id LEFT JOIN staff o ON o.id=c.owner_id
 WHERE f.anchor_kind='client'
 UNION ALL ${inquiryTasks(actor, true)})`,
    asOf,
  );
}
export async function inquiryFollowupSummary(
  p: Payload,
  actor: CrmActor,
  req: Partial<PayloadRequest>,
  asOf: string,
  id: number,
) {
  const summaries = await aggregate(
    p,
    req,
    sql`WITH candidates AS (SELECT q.id FROM inquiries q WHERE q.id=${id} AND ${scopeSQL("q", actor)}),task_rows AS (${inquiryTasks(actor, false)} AND q.id=${id})`,
    asOf,
  );
  return summaries.get(id)!;
}

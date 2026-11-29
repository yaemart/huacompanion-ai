import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { isManager } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import type { FollowupQueue } from "../../lib/crm-followup-queue";
import type { CrmActor } from "./access";
import { followupReadTransaction } from "./followup-read";
import { rows, scopeSQL, ownerColumns, integer } from "./overview-query";
export async function followupAssignmentQueue(
  p: Payload,
  user: CrmActor,
  page = 1,
  limit = 20,
): Promise<FollowupQueue> {
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 100000 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 50
  )
    throw new CrmError("分页超出范围");
  return followupReadTransaction(p, user, async (actor, req) => {
    if (!isManager(actor)) throw new CrmError("需要主管权限", 403);
    const result = await rows(
      p,
      req,
      sql`WITH visible AS (
    SELECT 'client' AS kind,c.id,c.reference,c.owner_id,${ownerColumns("c")},f.assignee_id
    FROM crm_followups f JOIN crm_clients c ON c.id=f.client_id LEFT JOIN staff o ON o.id=c.owner_id
    WHERE f.anchor_kind='client' AND f.state='pending' AND c.status='active' AND ${scopeSQL("c", actor)}
    UNION ALL
    SELECT 'inquiry',q.id,q.reference,q.owner_id,${ownerColumns("q")},f.assignee_id
    FROM crm_followups f JOIN inquiries q ON q.id=f.inquiry_id LEFT JOIN staff o ON o.id=q.owner_id
    WHERE f.anchor_kind='inquiry' AND f.state='pending' AND q.status<>'closed' AND q.coordination_stage IS DISTINCT FROM 'closed' AND ${scopeSQL("q", actor)}
  ) SELECT kind,id,reference,owner_id,owner_state,count(*)::integer AS pending_count
  FROM visible WHERE owner_state<>'valid' OR assignee_id IS DISTINCT FROM owner_id
  GROUP BY kind,id,reference,owner_id,owner_state ORDER BY kind,id`,
    );
    const items = result.map((r) => ({
      kind: r.kind as "client" | "inquiry",
      id: integer(r.id),
      reference: String(r.reference),
      pendingCount: integer(r.pending_count),
      effectiveAssigneeID: r.owner_state === "valid" ? integer(r.owner_id) : null,
    }));
    return {
      asOf: new Date().toISOString(),
      items: items.slice((page - 1) * limit, page * limit),
      total: items.length,
      page,
      limit,
    };
  });
}

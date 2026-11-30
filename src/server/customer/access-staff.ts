import type { Payload } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { CrmError } from "../../lib/crm";
import {
  parseAccessPage,
  type AccessPage,
  type AccessTarget,
  type PageQuery,
  type StaffAccessActor,
} from "../../lib/customer-access";
import { executeSQL } from "../db-types";
import { accessTransaction } from "./access-transaction";
import { currentAccessStaff, requireAccessTarget } from "./access-auth";
export type StaffGrantView = {
  grantID: number;
  capability: string;
  revision: number;
  sourceID: number;
  kind: string;
  evidence: string;
  reason: string;
  grantedAt: string;
  revokedAt: string | null;
};
export async function readStaffAccess(
  p: Payload,
  actor: StaffAccessActor,
  customerID: number,
  target: AccessTarget,
  query: PageQuery,
): Promise<AccessPage<StaffGrantView>> {
  return accessTransaction(p, "read", async (req) => {
    parseAccessPage(new URLSearchParams({ page: String(query.page), limit: String(query.limit) }));
    if (
      ![customerID, target.id].every(
        (id) => Number.isSafeInteger(id) && id > 0 && id <= 2147483647,
      ) ||
      !["inquiry", "service-case"].includes(target.kind)
    )
      throw new CrmError("请求无效", 400);
    const { inquiryID } = await requireAccessTarget(
      p,
      await currentAccessStaff(p, actor, req),
      target,
      req,
    );
    const field = target.kind === "inquiry" ? sql`g.inquiry_id` : sql`g.service_case_id`;
    const result = await executeSQL(
      p,
      (await req.transactionID)!,
      sql`
      WITH visible AS (
        SELECT g.id AS "grantID",g.capability,g.revision,s.id AS "sourceID",s.kind,s.evidence,s.reason,
          s.granted_at AS "grantedAt",s.revoked_at AS "revokedAt"
        FROM customer_business_grants g JOIN customer_grant_sources s ON s.grant_id=g.id
        WHERE g.customer_id=${customerID} AND g.target_kind=${target.kind} AND ${field}=${target.id} AND (
          s.kind='independent' OR
          (s.kind='crm-link' AND EXISTS (SELECT 1 FROM crm_inquiry_links cl
            WHERE cl.id=s.crm_link_id AND cl.inquiry_id=${inquiryID})) OR
          (s.kind='legacy-import' AND EXISTS (SELECT 1 FROM customer_access_cutovers c,
            jsonb_array_elements(CASE WHEN jsonb_typeof(c.coverage::jsonb)='array'
              THEN c.coverage::jsonb ELSE '[]'::jsonb END) e
            WHERE c.id=s.cutover_id AND c.customer_id=g.customer_id
              AND e->>'inquiryID'=${String(inquiryID)} AND e->>'legacyLinkID'=s.legacy_link_id::text
              AND e->'sourceIDs' @> jsonb_build_array(s.id)))
        )
      ), page AS (SELECT * FROM visible ORDER BY "sourceID" LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit})
      SELECT (SELECT count(*)::int FROM visible) AS total,
        coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY "sourceID") FROM page),'[]'::jsonb) AS docs`,
    );
    const totalDocs = Number(result.rows[0].total);
    return {
      docs: result.rows[0].docs as StaffGrantView[],
      totalDocs,
      ...query,
      hasMore: query.page * query.limit < totalDocs,
      asOf: new Date().toISOString(),
    };
  });
}

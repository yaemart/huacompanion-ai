import type { Payload } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { CrmError } from "../../lib/crm";
import {
  parseAccessPage,
  type AccessPage,
  type GrantExpected,
  type AccessTarget,
  type AccessTrack,
  type PageQuery,
  type StaffAccessActor,
} from "../../lib/customer-access";
import { executeSQL } from "../db-types";
import { accessTransaction } from "./access-transaction";
import { currentAccessStaff, requireAccessTarget } from "./access-auth";
import { hasBusinessCapability, accessTrack } from "./access-read";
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
export type StaffAccessPage = AccessPage<StaffGrantView> & {
  revisions: GrantExpected;
  crmSource: { target: AccessTarget; linkID: number; linkRevision: number } | null;
  activeSources: { view: number; confirm: number };
  capabilities: { view: boolean; confirm: boolean };
};
export async function readStaffAccess(
  p: Payload,
  actor: StaffAccessActor,
  customerID: number,
  target: AccessTarget,
  query: PageQuery,
): Promise<StaffAccessPage> {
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
    const slots = await executeSQL(
      p,
      (await req.transactionID)!,
      sql`
      SELECT coalesce(max(g.revision) FILTER (WHERE g.capability='view'),0) AS view,
        coalesce(max(g.revision) FILTER (WHERE g.capability='confirm-quote'),0) AS confirm,
        count(s.id) FILTER (WHERE g.capability='view' AND s.revoked_at IS NULL) AS "viewSources",
        count(s.id) FILTER (WHERE g.capability='confirm-quote' AND s.revoked_at IS NULL) AS "confirmSources"
      FROM customer_business_grants g LEFT JOIN customer_grant_sources s ON s.grant_id=g.id
      WHERE g.customer_id=${customerID} AND g.target_kind=${target.kind} AND ${field}=${target.id}`,
    );
    const links = await executeSQL(
      p,
      (await req.transactionID)!,
      sql`
      SELECT id,revision FROM crm_inquiry_links WHERE inquiry_id=${inquiryID} AND active LIMIT 2`,
    );
    if (links.rows.length > 1) throw new CrmError("CRM来源暂不可用", 503);
    const link = links.rows[0];
    const totalDocs = Number(result.rows[0].total);
    return {
      docs: result.rows[0].docs as StaffGrantView[],
      crmSource: link
        ? { target: { ...target }, linkID: Number(link.id), linkRevision: Number(link.revision) }
        : null,
      revisions: { view: Number(slots.rows[0].view), confirm: Number(slots.rows[0].confirm) },
      activeSources: {
        view: Number(slots.rows[0].viewSources),
        confirm: Number(slots.rows[0].confirmSources),
      },
      capabilities: {
        view: await hasBusinessCapability(p, customerID, target, "view", req),
        confirm: await hasBusinessCapability(p, customerID, target, "confirm-quote", req),
      },
      totalDocs,
      ...query,
      hasMore: query.page * query.limit < totalDocs,
      asOf: new Date().toISOString(),
    };
  });
}

export async function resolveAccessCustomer(
  p: Payload,
  actor: StaffAccessActor,
  target: AccessTarget,
  email: string,
): Promise<{ customerID: number; maskedEmail: string; track: AccessTrack }> {
  if (
    !target ||
    Object.keys(target).sort().join() !== "id,kind" ||
    !["inquiry", "service-case"].includes(target.kind) ||
    !Number.isSafeInteger(target.id) ||
    target.id < 1 ||
    target.id > 2147483647 ||
    typeof email !== "string" ||
    email.trim().length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  )
    throw new CrmError("核验请求无效", 400);
  const normalized = email.trim().toLowerCase();
  return accessTransaction(p, "read", async (req) => {
    await requireAccessTarget(p, await currentAccessStaff(p, actor, req), target, req);
    const accounts = await p.find({
      collection: "customer-accounts",
      where: { email: { equals: normalized } },
      limit: 2,
      depth: 0,
      req,
    });
    const account = accounts.docs[0];
    if (accounts.docs.length !== 1 || !account.active || !account.verifiedAt)
      throw new CrmError("业务不可用", 404);
    return {
      customerID: account.id,
      maskedEmail: normalized[0] + "***@" + normalized.split("@")[1],
      track: await accessTrack(p, account.id, req),
    };
  });
}

export async function readStaffInquiryContext(
  p: Payload,
  actor: StaffAccessActor,
  inquiryID: number,
) {
  if (!Number.isSafeInteger(inquiryID) || inquiryID < 1 || inquiryID > 2147483647)
    throw new CrmError("编号无效", 400);
  return accessTransaction(p, "read", async (req) => {
    const target = { kind: "inquiry" as const, id: inquiryID };
    const { reference } = await requireAccessTarget(
      p,
      await currentAccessStaff(p, actor, req),
      target,
      req,
    );
    const settings = await p.findGlobal({ slug: "customer-settings", req });
    return { target, reference, features: { customerCenter: settings.enabled === true } };
  });
}

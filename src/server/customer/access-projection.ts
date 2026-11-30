import type { Payload } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { parseAccessPage, type AccessPage, type PageQuery } from "../../lib/customer-access";
import { ContentError } from "../content/service";
import { executeSQL } from "../db-types";
import type { CustomerIdentity } from "./service";
import type { AccessInquiryView, AccessMessageView, TxReq } from "./access-types";
import { currentAccessCustomer } from "./access-auth";
import { accessTrack } from "./access-read";
import { accessTransaction } from "./access-transaction";
import { readAccessNotifications } from "./access-notifications";
import { customerBusinessError } from "./business-projection";
// The locator is historical evidence only. Current inquiry view is always required.
// Keep raw relationship validation and message reads in ONE statement snapshot: support uses 280.
function snapshot(customerID: number, inquiryID?: number) {
  const blanks =
    "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
  return sql`WITH authorized AS (
    SELECT q.id,q.reference,q.status,coalesce(q.coordination_stage::text,'') AS stage
    FROM inquiries q WHERE EXISTS (
      SELECT 1 FROM customer_business_grants g WHERE g.customer_id=${customerID}
      AND g.target_kind='inquiry' AND g.inquiry_id=q.id AND g.capability='view'
      AND EXISTS (SELECT 1 FROM customer_grant_sources s WHERE s.grant_id=g.id AND s.revoked_at IS NULL)
    ) ${inquiryID === undefined ? sql`` : sql`AND q.id=${inquiryID}::bigint`}
  ), located AS (
    SELECT q.*,c.id AS conversation_id,CASE WHEN x.n=0 THEN 'none'
      WHEN x.n=1 AND c.id IS NOT NULL AND
        CASE WHEN jsonb_typeof(c.inquiry_links::jsonb)='array' THEN
          jsonb_array_length(c.inquiry_links::jsonb)=1
          AND jsonb_typeof(c.inquiry_links::jsonb->0)='object'
          AND jsonb_typeof(c.inquiry_links::jsonb->0->'reference')='string'
          AND btrim(q.reference,${blanks})<>''
          AND c.inquiry_links::jsonb->0->>'reference'=q.reference ELSE false END
      THEN 'available' ELSE 'unavailable' END AS state
    FROM authorized q LEFT JOIN LATERAL (
      SELECT count(DISTINCT l.conversation_id) AS n,min(l.conversation_id) AS id
      FROM customer_inquiry_links l WHERE l.customer_id=${customerID} AND l.inquiry_id=q.id
    ) x ON true LEFT JOIN support_conversations c ON c.id=x.id
  )`;
}
export async function readAccessInquiries(
  p: Payload,
  customer: CustomerIdentity,
  query: PageQuery,
  req?: TxReq,
): Promise<AccessPage<AccessInquiryView>> {
  return projectionPage(p, customer, query, undefined, req) as Promise<
    AccessPage<AccessInquiryView>
  >;
}
export async function readAccessMessages(
  p: Payload,
  customer: CustomerIdentity,
  inquiryID: number,
  query: PageQuery,
  req?: TxReq,
): Promise<AccessPage<AccessMessageView>> {
  if (!Number.isSafeInteger(inquiryID) || inquiryID < 1) throw new ContentError("请求无效", 400);
  return projectionPage(p, customer, query, inquiryID, req) as Promise<
    AccessPage<AccessMessageView>
  >;
}
async function projectionPage(
  p: Payload,
  customer: CustomerIdentity,
  query: PageQuery,
  inquiryID?: number,
  req?: TxReq,
): Promise<AccessPage<AccessInquiryView | AccessMessageView>> {
  if (!req)
    return accessTransaction(p, "read", (r) => projectionPage(p, customer, query, inquiryID, r));
  try {
    parseAccessPage(new URLSearchParams({ page: String(query.page), limit: String(query.limit) }));
    await currentAccessCustomer(p, customer, req);
    if ((await accessTrack(p, customer.id, req)) !== "v1")
      throw new ContentError("咨询不可用", 404);
    const offset = (query.page - 1) * query.limit;
    const rows =
      inquiryID === undefined
        ? sql`, visible AS (
          SELECT id,reference,status,stage,state AS "messageState" FROM located
        ), page AS (SELECT * FROM visible ORDER BY id LIMIT ${query.limit} OFFSET ${offset})
        SELECT (SELECT count(*)::integer FROM visible) AS total,
          coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY id) FROM page),'[]'::jsonb) AS docs`
        : sql`, visible AS (
          SELECT m.id,m.text,m.author,m.created_at AS "createdAt" FROM support_messages m
          JOIN located q ON q.conversation_id=m.conversation_id AND q.state='available'
          WHERE m.visibility='public'
        ), page AS (SELECT * FROM visible ORDER BY "createdAt",id LIMIT ${query.limit} OFFSET ${offset})
        SELECT (SELECT state FROM located) AS state,(SELECT count(*)::integer FROM visible) AS total,
          coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY "createdAt",id) FROM page),'[]'::jsonb) AS docs`;
    const result = await executeSQL(
      p,
      (await req.transactionID)!,
      sql`${snapshot(customer.id, inquiryID)} ${rows}`,
    );
    const row = result.rows[0];
    if (inquiryID !== undefined) {
      if (!row.state) throw new ContentError("咨询不可用", 404);
      if (row.state === "unavailable")
        throw new ContentError("历史会话暂不可展示，请联系工作人员", 409);
    }
    return {
      docs: row.docs as (AccessInquiryView | AccessMessageView)[],
      totalDocs: Number(row.total),
      ...query,
      hasMore: query.page * query.limit < Number(row.total),
      asOf: new Date().toISOString(),
    };
  } catch (error) {
    throw customerBusinessError(error);
  }
}
export async function readAccessPortal(
  p: Payload,
  customer: CustomerIdentity,
  params: URLSearchParams,
  req: TxReq,
) {
  const current = await currentAccessCustomer(p, customer, req);
  if (!params.size)
    return {
      authenticated: true as const,
      track: "v1" as const,
      customerID: current.id,
      email: current.email,
    };
  const resource = params.get("resource");
  if (
    !resource ||
    !["inquiries", "messages", "notifications"].includes(resource) ||
    params.getAll("resource").length !== 1
  )
    throw new ContentError("请求无效", 400);
  const pageParams = new URLSearchParams(params);
  pageParams.delete("resource");
  let inquiryID: number | undefined;
  if (resource === "messages") {
    const raw = params.get("inquiryID") ?? "";
    if (
      params.getAll("inquiryID").length !== 1 ||
      !/^[1-9][0-9]*$/.test(raw) ||
      !Number.isSafeInteger(Number(raw))
    )
      throw new ContentError("请求无效", 400);
    inquiryID = Number(raw);
    pageParams.delete("inquiryID");
  }
  const query = parseAccessPage(pageParams);
  if (resource === "notifications") return readAccessNotifications(p, current, query, req);
  if (inquiryID !== undefined) return readAccessMessages(p, current, inquiryID, query, req);
  return readAccessInquiries(p, current, query, req);
}

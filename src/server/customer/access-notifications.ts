import type { Payload } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { relationID } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import {
  parseAccessPage,
  type AccessPage,
  type AccessTarget,
  type PageQuery,
} from "../../lib/customer-access";
import { executeSQL } from "../db-types";
import type { WorkflowEvent } from "../workflow/service";
import type { CustomerIdentity } from "./service";
import type { TxReq } from "./access-types";
import { currentAccessCustomer } from "./access-auth";
import { accessTrack, hasBusinessCapability } from "./access-read";
import { accessRows, customerBusinessError } from "./business-projection";
import { accessTransaction } from "./access-transaction";
export type AccessNoticeView = {
  id: number;
  type: string;
  title: string;
  target: AccessTarget;
  readAt: string | null;
  createdAt: string;
};
export async function notificationEventTarget(p: Payload, event: WorkflowEvent, req: TxReq) {
  if (event.serviceCase === undefined) return;
  const c = await p.findByID({
    collection: "service-cases",
    id: event.serviceCase,
    depth: 0,
    req,
    disableErrors: true,
  });
  if (!c || Number(relationID(c.inquiry)) !== Number(event.inquiry))
    throw new CrmError("通知目标不可用", 503);
}
export async function customerEventRecipients(
  p: Payload,
  event: WorkflowEvent,
  req: TxReq,
): Promise<number[]> {
  await notificationEventTarget(p, event, req);
  const links = await accessRows(
    p,
    "customer-inquiry-links",
    {
      and: [{ inquiry: { equals: event.inquiry } }, { active: { equals: true } }],
    },
    req,
  );
  const legacy = new Set(links.map((l) => Number(relationID(l.customer))));
  const grants =
    event.serviceCase === undefined
      ? []
      : await accessRows(
          p,
          "customer-business-grants",
          {
            and: [
              { serviceCase: { equals: event.serviceCase } },
              { targetKind: { equals: "service-case" } },
              { capability: { equals: "view" } },
            ],
          },
          req,
        );
  const recipients = [];
  for (const id of [
    ...new Set([...legacy, ...grants.map((g) => Number(relationID(g.customer)))]),
  ].sort((a, b) => a - b)) {
    const account = await p.findByID({
      collection: "customer-accounts",
      id,
      depth: 0,
      req,
      disableErrors: true,
    });
    if (!account?.active || !account.verifiedAt) continue;
    const track = await accessTrack(p, id, req);
    if (
      track === "legacy"
        ? legacy.has(id)
        : event.serviceCase !== undefined &&
          (await hasBusinessCapability(
            p,
            id,
            { kind: "service-case", id: event.serviceCase },
            "view",
            req,
          ))
    )
      recipients.push(id);
  }
  return recipients;
}
/** Internal delivery probe; callers own the authorization transaction. Never authenticates a browser. */
export async function noticeTargets(
  p: Payload,
  customerID: number,
  req: TxReq,
  notificationID?: number,
) {
  const targets = new Map<number, AccessTarget>();
  const account = await p.findByID({
    collection: "customer-accounts",
    id: customerID,
    depth: 0,
    req,
    disableErrors: true,
  });
  if (
    !account?.active ||
    !account.verifiedAt ||
    !(await p.findGlobal({ slug: "customer-settings", req })).enabled
  )
    return targets;
  const legacy = (await accessTrack(p, customerID, req)) === "legacy";
  const result = await executeSQL(
    p,
    (await req.transactionID)!,
    sql`
    SELECT n.id,n.inquiry_id,n.service_case_id,q.id AS inquiry_exists,c.inquiry_id AS case_inquiry,
      CASE WHEN ${legacy} THEN EXISTS (
        SELECT 1 FROM customer_inquiry_links l WHERE l.customer_id=${customerID} AND l.inquiry_id=n.inquiry_id AND l.active=true
      ) ELSE EXISTS (
        SELECT 1 FROM customer_business_grants g WHERE g.customer_id=${customerID} AND g.capability='view'
        AND ((n.service_case_id IS NOT NULL AND g.target_kind='service-case' AND g.service_case_id=n.service_case_id)
          OR (n.service_case_id IS NULL AND g.target_kind='inquiry' AND g.inquiry_id=n.inquiry_id))
        AND EXISTS (SELECT 1 FROM customer_grant_sources s WHERE s.grant_id=g.id AND s.revoked_at IS NULL)
      ) END AS allowed
    FROM workflow_customer_notifications n LEFT JOIN inquiries q ON q.id=n.inquiry_id
    LEFT JOIN service_cases c ON c.id=n.service_case_id
    WHERE n.customer_id=${customerID} ${notificationID === undefined ? sql`` : sql`AND n.id=${notificationID}`} ORDER BY n.id`,
  );
  for (const row of result.rows) {
    if (
      !row.inquiry_exists ||
      (row.service_case_id !== null && Number(row.case_inquiry) !== Number(row.inquiry_id))
    )
      throw new CrmError("通知目标不可用", 503);
    if (row.allowed)
      targets.set(Number(row.id), {
        kind: row.service_case_id === null ? "inquiry" : "service-case",
        id: Number(row.service_case_id ?? row.inquiry_id),
      });
  }
  return targets;
}
export async function notificationAccess(
  p: Payload,
  customerID: number,
  notificationID: number,
  req: TxReq,
): Promise<{ allowed: boolean; target: AccessTarget | null }> {
  try {
    const n = await p.findByID({
      collection: "workflow-customer-notifications",
      id: notificationID,
      req,
      depth: 0,
      disableErrors: true,
    });
    if (!n || Number(relationID(n.customer)) !== customerID)
      return { allowed: false, target: null };
    const target =
      (await noticeTargets(p, customerID, req, notificationID)).get(notificationID) ?? null;
    return { allowed: target !== null, target };
  } catch (error) {
    throw customerBusinessError(error);
  }
}
export async function readAccessNotifications(
  p: Payload,
  customer: CustomerIdentity,
  query: PageQuery,
  req?: TxReq,
): Promise<AccessPage<AccessNoticeView>> {
  if (!req)
    return accessTransaction(p, "read", (r) => readAccessNotifications(p, customer, query, r));
  try {
    parseAccessPage(new URLSearchParams({ page: String(query.page), limit: String(query.limit) }));
    await currentAccessCustomer(p, customer, req);
    const targets = await noticeTargets(p, customer.id, req);
    const ids = [...targets.keys()].slice((query.page - 1) * query.limit, query.page * query.limit);
    const docs = ids.length
      ? (await accessRows(p, "workflow-customer-notifications", { id: { in: ids } }, req)).map(
          (n) => ({
            id: n.id,
            type: n.type,
            title: n.title,
            target: targets.get(n.id)!,
            readAt: n.readAt ?? null,
            createdAt: n.createdAt,
          }),
        )
      : [];
    return {
      docs,
      page: query.page,
      limit: query.limit,
      totalDocs: targets.size,
      hasMore: query.page * query.limit < targets.size,
      asOf: new Date().toISOString(),
    };
  } catch (error) {
    throw customerBusinessError(error);
  }
}
export async function markAccessNoticeRead(
  p: Payload,
  customer: CustomerIdentity,
  notificationID: number,
  req?: TxReq,
): Promise<{ ok: true }> {
  if (!req)
    return accessTransaction(p, "write", (r) =>
      markAccessNoticeRead(p, customer, notificationID, r),
    );
  try {
    await currentAccessCustomer(p, customer, req);
    if (!(await notificationAccess(p, customer.id, notificationID, req)).allowed)
      throw new CrmError("通知不可用", 404);
    const n = await p.findByID({
      collection: "workflow-customer-notifications",
      id: notificationID,
      req,
      depth: 0,
    });
    if (!n.readAt)
      await p.update({
        collection: "workflow-customer-notifications",
        id: notificationID,
        data: { readAt: new Date().toISOString() },
        req,
      });
    return { ok: true };
  } catch (error) {
    throw customerBusinessError(error);
  }
}

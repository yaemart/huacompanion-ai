import { sql } from "@payloadcms/db-postgres";
import { executeSQL } from "../db-types";
import { hasBusinessCapability } from "./access-read";
import { createLocalReq, type Payload } from "payload";
import { isOperator, relationID, type Staff } from "../../cms/access";
import { usableCustomerSession } from "../../lib/customer";
import { CrmError } from "../../lib/crm";
import type { AccessTarget, StaffAccessActor } from "../../lib/customer-access";
import type { CustomerIdentity } from "./service";
import type { TxReq } from "./access-types";
export async function authenticateAccessStaff(
  p: Payload,
  headers: Headers,
): Promise<StaffAccessActor> {
  const { user } = await p.auth({ headers });
  if (!user || user.collection !== "staff") throw new CrmError("请先登录", 401);
  if (!isOperator(user)) throw new CrmError("无业务权限", 403);
  return { id: Number(user.id), headers: new Headers(headers) };
}
export async function currentAccessStaff(
  p: Payload,
  actor: StaffAccessActor,
  req: TxReq,
): Promise<NonNullable<Staff>> {
  const { user } = await p.auth({ headers: actor.headers, req: await createLocalReq({ req }, p) });
  if (!user || user.collection !== "staff" || Number(user.id) !== actor.id)
    throw new CrmError("登录已失效", 401);
  if (!isOperator(user)) throw new CrmError("无业务权限", 403);
  return user;
}
export async function currentAccessCustomer(
  p: Payload,
  customer: CustomerIdentity,
  req: TxReq,
): Promise<CustomerIdentity> {
  if (
    !customer.customerSessionID ||
    !(await p.findGlobal({ slug: "customer-settings", req })).enabled
  )
    throw new CrmError("客户会话无效", 401);
  const session = await p.findByID({
    collection: "customer-sessions",
    id: customer.customerSessionID,
    depth: 0,
    req,
    disableErrors: true,
  });
  if (
    !usableCustomerSession(session) ||
    Number(relationID(session.customer)) !== Number(customer.id)
  )
    throw new CrmError("客户会话无效", 401);
  const account = await p.findByID({
    collection: "customer-accounts",
    id: customer.id,
    depth: 0,
    req,
    disableErrors: true,
  });
  if (!account?.active || !account.verifiedAt) throw new CrmError("客户会话无效", 401);
  return { id: account.id, email: account.email, customerSessionID: session.id };
}
export async function requireAccessTarget(
  p: Payload,
  staff: NonNullable<Staff>,
  target: AccessTarget,
  req: TxReq,
): Promise<{ inquiryID: number; teamID: number; reference: string }> {
  if (!isOperator(staff)) throw new CrmError("无业务权限", 403);
  const item =
    target.kind === "service-case"
      ? await p.findByID({
          collection: "service-cases",
          id: target.id,
          depth: 0,
          req,
          disableErrors: true,
        })
      : null;
  const inquiryID = target.kind === "inquiry" ? target.id : relationID(item?.inquiry);
  if (!inquiryID) throw new CrmError("业务不可用", 404);
  const q = await p.findByID({
    collection: "inquiries",
    id: inquiryID,
    overrideAccess: false,
    user: staff,
    depth: 0,
    req,
    disableErrors: true,
  });
  if (!q) throw new CrmError("业务不可用", 404);
  return {
    inquiryID: Number(q.id),
    teamID: Number(relationID(q.team) ?? 0),
    reference: q.reference,
  };
}

// Financial capabilities remain attached to the view sources present at authorization time.
export async function currentCaseViewSources(
  p: Payload,
  customerID: number,
  caseID: number,
  req: TxReq,
) {
  const target = { kind: "service-case" as const, id: caseID };
  if (!(await hasBusinessCapability(p, customerID, target, "view", req)))
    throw new CrmError("服务单不可用", 404);
  const account = await p.findByID({
    collection: "customer-accounts",
    id: customerID,
    depth: 0,
    req,
    disableErrors: true,
  });
  if (!account?.active || !account.verifiedAt) throw new CrmError("服务单不可用", 404);
  const { rows } = await executeSQL(
    p,
    await req.transactionID!,
    sql`SELECT s.id FROM customer_grant_sources s
   JOIN customer_business_grants g ON g.id=s.grant_id WHERE g.customer_id=${customerID} AND g.target_kind='service-case'
   AND g.service_case_id=${caseID} AND g.capability='view' AND s.revoked_at IS NULL ORDER BY s.id`,
  );
  if (!rows.length) throw new CrmError("服务单不可用", 404);
  return rows.map((r) => Number(r.id));
}

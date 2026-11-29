import { transactionSession } from "../../server/db-types";
import { parseAccessEvidence } from "../../lib/customer-access";
import { APIError } from "payload";
import type { CollectionBeforeChangeHook, CollectionBeforeDeleteHook } from "payload";
import { customerAccessWriteToken } from "../../server/customer/access-trusted";
const relationFields = new Set([
  "grant",
  "createdBy",
  "crmLink",
  "legacyLink",
  "cutover",
  "revokedBy",
]);
const relation = (v: unknown) => (v && typeof v === "object" && "id" in v ? v.id : v);
export const protectCustomerAccess: CollectionBeforeChangeHook = ({
  req,
  collection,
  operation,
  data,
  originalDoc,
}) => {
  if (req.context.customerAccessWriteToken !== customerAccessWriteToken)
    throw new APIError("只能通过专用授权服务写入", 403);
  const allowed = new Set(
    collection.fields.flatMap((field) => ("name" in field ? [field.name] : [])),
  );
  for (const key of Reflect.ownKeys(data))
    if (typeof key !== "string" || !allowed.has(key))
      throw new APIError("授权记录含未定义字段", 400);
  if (collection.slug === "customer-grant-sources") {
    for (const key of ["evidence", "reason", "revocationReason"])
      if (data[key] !== undefined && data[key] !== null) data[key] = parseAccessEvidence(data[key]);
  }
  if (operation === "update" && collection.slug === "customer-access-receipts")
    throw new APIError("历史回执不可修改", 403);
  if (operation === "update" && collection.slug === "customer-grant-sources") {
    const revocation = ["revokedBy", "revokedAt", "revocationReason"];
    for (const key of Object.keys(data)) {
      if (key === "updatedAt") continue;
      if (!revocation.includes(key) || originalDoc.revokedAt) {
        if (
          JSON.stringify(relationFields.has(key) ? relation(data[key]) : data[key]) !==
          JSON.stringify(relationFields.has(key) ? relation(originalDoc[key]) : originalDoc[key])
        )
          throw new APIError("授权来源历史不可修改", 403);
      }
    }
  }
  return data;
};
export const preserveCustomerAccess: CollectionBeforeDeleteHook = () => {
  throw new APIError("授权历史不可删除", 403);
};

/** Serialize native account/session writes with authorization decisions. */
export const customerAccessAccountLock: CollectionBeforeChangeHook = async ({ req, data }) => {
  const id = await req.transactionID;
  if (!id) throw new APIError("客户账户更改需要事务", 500);
  const db = transactionSession(req.payload, id).db;
  await db.execute("SELECT pg_advisory_xact_lock(726281)");
  await db.execute("SELECT pg_advisory_xact_lock(726283)");
  return data;
};
export const customerAccessAccountDeleteLock: CollectionBeforeDeleteHook = async ({ req }) => {
  const id = await req.transactionID;
  if (!id) throw new APIError("客户账户更改需要事务", 500);
  const db = transactionSession(req.payload, id).db;
  await db.execute("SELECT pg_advisory_xact_lock(726281)");
  await db.execute("SELECT pg_advisory_xact_lock(726283)");
};
export async function customerAccessStaffLogout({
  req,
}: {
  req: import("payload").PayloadRequest;
}) {
  const id = await req.transactionID;
  if (!id) throw new APIError("员工退出需要事务", 500);
  const db = transactionSession(req.payload, id).db;
  // Logout takes only the authority lock: an existing CRM request can hold business
  // while waiting for the mail lock, and must be able to observe a completed logout.
  await db.execute("SELECT pg_advisory_xact_lock(726272)");
}

import { APIError } from "payload";
import type { CollectionBeforeChangeHook, CollectionBeforeDeleteHook } from "payload";
import { customerAccessWriteToken } from "../../server/customer/access-trusted";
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
  if (operation === "update" && collection.slug === "customer-access-receipts")
    throw new APIError("历史回执不可修改", 403);
  if (operation === "update" && collection.slug === "customer-grant-sources") {
    const revocation = ["revokedBy", "revokedAt", "revocationReason"];
    for (const key of Object.keys(data)) {
      if (key === "updatedAt") continue;
      if (!revocation.includes(key) || originalDoc.revokedAt) {
        if (JSON.stringify(relation(data[key])) !== JSON.stringify(relation(originalDoc[key])))
          throw new APIError("授权来源历史不可修改", 403);
      }
    }
  }
  return data;
};
export const preserveCustomerAccess: CollectionBeforeDeleteHook = () => {
  throw new APIError("授权历史不可删除", 403);
};

import { APIError, type Payload, type PayloadRequest } from "payload";
import { quoteSnapshotReleased } from "../../server/business/quote-v3-release";
import { transactionSession } from "../../server/db-types";

export const quoteV3StorageToken = Symbol("quote-v3-storage");
export async function quoteV3StorageSession(p: Payload, req: Partial<PayloadRequest>) {
  const id = await req.transactionID;
  const purpose = process.env.HUA_QUOTE_SNAPSHOT_RUN_ID;
  if (
    req.context?.quoteV3StorageToken !== quoteV3StorageToken ||
    !id ||
    req.context?.quoteV3StorageTransactionID !== id ||
    !transactionSession(p, id) ||
    !purpose ||
    !/^[a-f0-9]{32}$/.test(purpose) ||
    purpose !== process.env.HUA_CRM_RESTORE_RUN_ID ||
    !(await quoteSnapshotReleased(p, { transactionID: id }))
  )
    throw new APIError("格式3存储尚未开放", 503);
  return transactionSession(p, id).db;
}

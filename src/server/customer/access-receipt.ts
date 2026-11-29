import { createHmac } from "node:crypto";
import type { Payload } from "payload";
import { relationID } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import { customerAccessWriteToken } from "./access-trusted";
import type { TxReq } from "./access-types";
type Principal = { kind: "staff" | "customer"; id: number };
const digest = (p: Payload, text: string) =>
  createHmac("sha256", p.secret).update(text).digest("hex");
export async function readAccessReceipt(
  p: Payload,
  principal: Principal,
  operationKey: string,
  canonicalBody: string,
  req: TxReq,
): Promise<unknown | null> {
  const key = `${principal.kind}:${principal.id}:${operationKey}`;
  const receipt = (
    await p.find({
      collection: "customer-access-receipts",
      where: { key: { equals: key } },
      limit: 1,
      depth: 0,
      req,
    })
  ).docs[0];
  if (!receipt) return null;
  if (
    receipt.epoch !== digest(p, "customer-access-epoch-v1") ||
    receipt.inputDigest !== digest(p, `customer-access-input-v1:${canonicalBody}`)
  )
    throw new CrmError("请求编号冲突", 409);
  if (
    receipt.principalKind !== principal.kind ||
    receipt.key !== key ||
    receipt.operationKey !== operationKey ||
    Number(relationID(principal.kind === "staff" ? receipt.staff : receipt.customer)) !==
      principal.id ||
    relationID(principal.kind === "staff" ? receipt.customer : receipt.staff) !== undefined ||
    receipt.action !== (JSON.parse(canonicalBody) as { action: string }).action ||
    receipt.result === null
  )
    throw new CrmError("回执不可用", 503);
  return receipt.result;
}
export async function writeAccessReceipt(
  p: Payload,
  principal: Principal,
  operationKey: string,
  canonicalBody: string,
  result: unknown,
  req: TxReq,
): Promise<void> {
  const parsed = JSON.parse(canonicalBody) as { action: string };
  await p.create({
    collection: "customer-access-receipts",
    req,
    context: { ...req.context, customerAccessWriteToken },
    data: {
      principalKind: principal.kind,
      ...(principal.kind === "staff" ? { staff: principal.id } : { customer: principal.id }),
      operationKey,
      key: `${principal.kind}:${principal.id}:${operationKey}`,
      action: parsed.action,
      inputDigest: digest(p, `customer-access-input-v1:${canonicalBody}`),
      epoch: digest(p, "customer-access-epoch-v1"),
      result: result as Record<string, unknown>,
    },
  });
}

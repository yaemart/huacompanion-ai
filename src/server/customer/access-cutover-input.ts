import type { Payload } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { parseAccessEvidence } from "../../lib/customer-access";
import { CrmError } from "../../lib/crm";
import { executeSQL } from "../db-types";
import type { CutoverCommand, TxReq } from "./access-types";
const id = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 2147483647;
const keys = (v: unknown, names: string[]): v is Record<string, unknown> =>
  !!v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(v)) &&
  Reflect.ownKeys(v).every((k) => typeof k === "string" && names.includes(k));
export function parseCutoverCommand(raw: unknown): CutoverCommand {
  const names = [
    "action",
    "operationKey",
    "expectedActorID",
    "customerID",
    "baselineDigest",
    "reason",
    "confirmations",
  ];
  if (
    !keys(raw, names) ||
    raw.action !== "apply-cutover" ||
    !id(raw.expectedActorID) ||
    !id(raw.customerID) ||
    typeof raw.operationKey !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      raw.operationKey,
    ) ||
    typeof raw.baselineDigest !== "string" ||
    !/^[0-9a-f]{64}$/.test(raw.baselineDigest)
  )
    throw new CrmError("转换请求格式无效", 400);
  const supplied = raw.confirmations === undefined ? [] : raw.confirmations;
  if (!Array.isArray(supplied) || supplied.length > 200) throw new CrmError("确认列表无效", 400);
  const confirmations = supplied
    .map((c) => {
      if (!keys(c, ["caseID", "evidence"]) || !id(c.caseID)) throw new CrmError("确认项无效", 400);
      return { caseID: c.caseID, evidence: parseAccessEvidence(c.evidence) };
    })
    .sort((a, b) => a.caseID - b.caseID);
  if (new Set(confirmations.map((c) => c.caseID)).size !== confirmations.length)
    throw new CrmError("确认项重复", 400);
  return {
    action: "apply-cutover",
    operationKey: raw.operationKey.toLowerCase(),
    expectedActorID: raw.expectedActorID,
    customerID: raw.customerID,
    baselineDigest: raw.baselineDigest,
    reason: parseAccessEvidence(raw.reason),
    confirmations,
  };
}
export async function assertCutoverTransaction(p: Payload, req: TxReq) {
  const tx = await req.transactionID;
  if (!tx) throw new CrmError("转换需要事务", 503);
  const held = await executeSQL(
    p,
    tx,
    sql`SELECT count(DISTINCT objid)::int AS n FROM pg_locks
      WHERE locktype='advisory' AND pid=pg_backend_pid() AND granted
      AND mode='ExclusiveLock' AND classid=0 AND objsubid=1
      AND objid IN (726280,726281,726283,726272)`,
  );
  if ((held.rows[0] as { n: number }).n !== 4) throw new CrmError("转换需要完整锁协议", 503);
}

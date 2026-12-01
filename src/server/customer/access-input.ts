import { CrmError } from "../../lib/crm";
import { parseGrantCommand } from "../../lib/customer-access";
import { parseCutoverCommand } from "./access-cutover-input";
import type { ImportedRevokeCommand } from "./access-types";
export function parseAccessCommand(raw: unknown) {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(raw))
  )
    throw new CrmError("授权请求格式无效", 400);
  const d = raw as Record<string, unknown>;
  const imported = d.action === "revoke-imported-link";
  if (
    imported &&
    Reflect.ownKeys(d).some(
      (k) =>
        typeof k !== "string" ||
        ![
          "action",
          "customerID",
          "legacyLinkID",
          "expectedDigest",
          "operationKey",
          "expectedActorID",
          "reason",
        ].includes(k),
    )
  )
    throw new CrmError("撤销请求格式无效", 400);
  if (
    imported &&
    (typeof d.legacyLinkID !== "number" ||
      !Number.isSafeInteger(d.legacyLinkID) ||
      d.legacyLinkID < 1 ||
      d.legacyLinkID > 2147483647)
  )
    throw new CrmError("编号无效", 400);
  const cutover = imported
    ? parseCutoverCommand({
        action: "apply-cutover",
        customerID: d.customerID,
        expectedActorID: d.expectedActorID,
        operationKey: d.operationKey,
        baselineDigest: d.expectedDigest,
        reason: d.reason,
      })
    : null;
  const command = cutover
    ? {
        action: "revoke-imported-link" as const,
        customerID: cutover.customerID,
        expectedActorID: cutover.expectedActorID,
        operationKey: cutover.operationKey,
        expectedDigest: cutover.baselineDigest,
        reason: cutover.reason,
        legacyLinkID: d.legacyLinkID,
      }
    : d.action === "apply-cutover"
      ? parseCutoverCommand(raw)
      : parseGrantCommand(raw);
  const bounded = (v: unknown) => {
    if (typeof v === "number" && (!Number.isSafeInteger(v) || v < 0 || v > 2147483647))
      throw new CrmError("编号或版本无效", 400);
    if (v && typeof v === "object")
      for (const [key, value] of Object.entries(v)) if (key !== "expected") bounded(value);
  };
  bounded(command);
  return command as Exclude<typeof command, { legacyLinkID: unknown }> | ImportedRevokeCommand;
}

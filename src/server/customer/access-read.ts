import type { Payload } from "payload";
import type { CustomerAccessCutover } from "../../../payload-types";
import type { AccessCapability, AccessTarget, AccessTrack } from "../../lib/customer-access";
import { CrmError } from "../../lib/crm";
import type { TxReq } from "./access-types";
export function validAccessMarker(d: CustomerAccessCutover): boolean {
  return (
    ["native", "import"].includes(d.kind) &&
    Number.isSafeInteger(d.revision) &&
    d.revision >= 1 &&
    Array.isArray(d.coverage) &&
    d.coverage.every((v) => v !== null && typeof v === "object" && !Array.isArray(v)) &&
    Array.isArray(d.reviewCases) &&
    d.reviewCases.every((v) => typeof v === "number" && Number.isSafeInteger(v) && v > 0) &&
    new Set(d.reviewCases).size === d.reviewCases.length &&
    (d.kind !== "native" || (d.coverage.length === 0 && d.reviewCases.length === 0))
  );
}
export async function accessTrack(
  p: Payload,
  customerID: number,
  req: TxReq,
): Promise<AccessTrack> {
  const d = (
    await p.find({
      collection: "customer-access-cutovers",
      where: { customer: { equals: customerID } },
      limit: 2,
      depth: 0,
      req,
    })
  ).docs;
  if (!d.length) return "legacy";
  if (d.length !== 1 || !validAccessMarker(d[0])) throw new CrmError("授权状态不可用", 503);
  return "v1";
}
export async function hasBusinessCapability(
  p: Payload,
  customerID: number,
  target: AccessTarget,
  capability: AccessCapability,
  req: TxReq,
): Promise<boolean> {
  if ((await accessTrack(p, customerID, req)) !== "v1") return false;
  if (target.kind === "inquiry" && capability === "confirm-quote") return false;
  const grants = await p.find({
    collection: "customer-business-grants",
    where: {
      and: [
        { customer: { equals: customerID } },
        { targetKind: { equals: target.kind } },
        { [target.kind === "inquiry" ? "inquiry" : "serviceCase"]: { equals: target.id } },
        { capability: { equals: capability } },
      ],
    },
    limit: 1,
    depth: 0,
    req,
  });
  if (!grants.docs.length) return false;
  const sources = await p.count({
    collection: "customer-grant-sources",
    where: { and: [{ grant: { equals: grants.docs[0].id } }, { revokedAt: { exists: false } }] },
    req,
  });
  if (!sources.totalDocs) return false;
  if (capability === "confirm-quote")
    return hasBusinessCapability(p, customerID, target, "view", req);
  return true;
}

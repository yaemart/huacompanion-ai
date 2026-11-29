import type { Payload } from "payload";
import type { AccessCapability, AccessTarget, AccessTrack } from "../../lib/customer-access";
import { CrmError } from "../../lib/crm";
import type { TxReq } from "./access-types";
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
  if (
    d.length !== 1 ||
    !["native", "import"].includes(d[0].kind) ||
    !Number.isSafeInteger(d[0].revision) ||
    d[0].revision < 1 ||
    !Array.isArray(d[0].coverage) ||
    !d[0].coverage.every((v) => v !== null && typeof v === "object" && !Array.isArray(v)) ||
    !Array.isArray(d[0].reviewCases) ||
    !d[0].reviewCases.every((v) => typeof v === "number" && Number.isSafeInteger(v) && v > 0) ||
    new Set(d[0].reviewCases).size !== d[0].reviewCases.length ||
    (d[0].kind === "native" && (d[0].coverage.length !== 0 || d[0].reviewCases.length !== 0))
  )
    throw new CrmError("授权状态不可用", 503);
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

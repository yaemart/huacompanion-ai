import type { Payload } from "payload";
import { relationID } from "../../cms/access";
import { validAccessMarker } from "./access-read";
import { legacySourceDigest } from "./access-preview";
import type { ImportedCoverage, TxReq } from "./access-types";
const id = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 2147483647;
const ids = (v: unknown): v is number[] =>
  Array.isArray(v) && v.every(id) && new Set(v).size === v.length;
export function readCoverage(value: unknown): ImportedCoverage[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const rows = value as ImportedCoverage[];
  for (const r of rows) {
    if (
      !r ||
      typeof r !== "object" ||
      Array.isArray(r) ||
      Object.keys(r).sort().join() !==
        [
          "legacyLinkID",
          "sourceDigest",
          "inquiryID",
          "caseIDs",
          "conversationID",
          "messageState",
          "sourceIDs",
        ]
          .sort()
          .join() ||
      !id(r.legacyLinkID) ||
      !id(r.inquiryID) ||
      typeof r.sourceDigest !== "string" ||
      !/^[0-9a-f]{64}$/.test(r.sourceDigest) ||
      !ids(r.caseIDs) ||
      r.caseIDs.length > 200 ||
      !ids(r.sourceIDs) ||
      r.sourceIDs.length !== 1 + r.caseIDs.length ||
      (r.conversationID !== null && !id(r.conversationID)) ||
      !["available", "unavailable"].includes(r.messageState)
    )
      return null;
  }
  if (new Set(rows.map((r) => r.legacyLinkID)).size !== rows.length) return null;
  const sourceIDs = rows.flatMap((r) => r.sourceIDs);
  return new Set(sourceIDs).size === sourceIDs.length ? rows : null;
}
/** Historical ownership, never current source activity or a recomputed current case list. */
export async function legacyCoverageComplete(
  p: Payload,
  legacyLinkID: number,
  req: TxReq,
): Promise<boolean> {
  if (!id(legacyLinkID)) return false;
  const link = await p.findByID({
    collection: "customer-inquiry-links",
    id: legacyLinkID,
    depth: 0,
    req,
    disableErrors: true,
  });
  if (!link || link.active !== true) return false;
  const markers = (
    await p.find({
      collection: "customer-access-cutovers",
      where: { customer: { equals: relationID(link.customer) } },
      limit: 2,
      depth: 0,
      req,
    })
  ).docs;
  if (markers.length !== 1 || !validAccessMarker(markers[0]) || markers[0].kind !== "import")
    return false;
  const marker = markers[0],
    coverage = readCoverage(marker.coverage);
  const entry = coverage?.find((r) => r.legacyLinkID === legacyLinkID);
  if (
    !entry ||
    entry.sourceDigest !== legacySourceDigest(link) ||
    entry.inquiryID !== relationID(link.inquiry) ||
    entry.conversationID !== (relationID(link.conversation) ?? null)
  )
    return false;
  const sources = (
    await p.find({
      collection: "customer-grant-sources",
      where: { legacyLink: { equals: legacyLinkID } },
      limit: 202,
      pagination: false,
      depth: 0,
      req,
    })
  ).docs;
  if (
    sources.length !== entry.sourceIDs.length ||
    sources.some(
      (s) =>
        s.kind !== "legacy-import" ||
        relationID(s.cutover) !== marker.id ||
        !entry.sourceIDs.includes(s.id),
    )
  )
    return false;
  const targets = new Set<string>();
  for (const source of sources) {
    const grant = await p.findByID({
      collection: "customer-business-grants",
      id: Number(relationID(source.grant)),
      depth: 0,
      req,
      disableErrors: true,
    });
    if (
      !grant ||
      relationID(grant.customer) !== relationID(link.customer) ||
      grant.capability !== "view"
    )
      return false;
    const key =
      grant.targetKind === "inquiry" && relationID(grant.inquiry) === entry.inquiryID
        ? "inquiry"
        : grant.targetKind === "service-case" &&
            entry.caseIDs.includes(Number(relationID(grant.serviceCase)))
          ? `case:${relationID(grant.serviceCase)}`
          : null;
    if (!key || targets.has(key)) return false;
    targets.add(key);
  }
  return targets.size === 1 + entry.caseIDs.length && targets.has("inquiry");
}

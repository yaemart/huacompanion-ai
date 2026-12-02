import type { CutoverPreview } from "../../server/customer/access-types.ts";
const fields = (v: unknown, names: string[]): v is Record<string, unknown> =>
  !!v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  Object.keys(v).sort().join() === [...names].sort().join();
const id = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 2147483647;
const ids = (v: unknown): v is number[] =>
  Array.isArray(v) && v.every(id) && new Set(v).size === v.length;
const digest = (v: unknown) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
const same = (a: number[], b: number[]) => a.length === b.length && a.every((v) => b.includes(v));
export function parseCutoverPreview(
  value: unknown,
  customerID: number,
): CutoverPreview | undefined {
  if (
    !fields(value, [
      "customerID",
      "expectedTrack",
      "baselineDigest",
      "asOf",
      "links",
      "cases",
      "reviewCases",
      "blocked",
    ]) ||
    !id(value.customerID) ||
    value.customerID !== customerID ||
    value.expectedTrack !== "legacy" ||
    !digest(value.baselineDigest) ||
    typeof value.asOf !== "string" ||
    !Number.isFinite(Date.parse(value.asOf)) ||
    new Date(value.asOf).toISOString() !== value.asOf ||
    !Array.isArray(value.links) ||
    value.links.length > 100 ||
    !ids(value.cases) ||
    value.cases.length > 200 ||
    !ids(value.reviewCases) ||
    !Array.isArray(value.blocked)
  )
    return;
  for (const l of value.links)
    if (
      !fields(l, [
        "legacyLinkID",
        "sourceDigest",
        "inquiryID",
        "caseIDs",
        "conversationID",
        "messageState",
      ]) ||
      !id(l.legacyLinkID) ||
      !id(l.inquiryID) ||
      !digest(l.sourceDigest) ||
      !ids(l.caseIDs) ||
      (l.conversationID !== null && !id(l.conversationID)) ||
      (l.messageState !== "available" && l.messageState !== "unavailable") ||
      (l.messageState === "available" && l.conversationID === null)
    )
      return;
  for (const b of value.blocked)
    if (
      !fields(b, ["code", "referenceID"]) ||
      typeof b.code !== "string" ||
      !["inactive-account", "invalid-source", "capacity", "track-conflict"].includes(b.code) ||
      (b.referenceID !== null && !id(b.referenceID))
    )
      return;
  const p = value as unknown as CutoverPreview;
  if (p.blocked.length)
    return p.links.length || p.cases.length || p.reviewCases.length ? undefined : p;
  if (
    new Set(p.links.map((l) => l.legacyLinkID)).size !== p.links.length ||
    !same(p.cases, p.reviewCases)
  )
    return;
  const inquiries = new Map<number, number[]>(),
    cases = new Map<number, number>(),
    messages = new Map<string, string>(),
    readable = new Map<number, number>();
  for (const l of p.links) {
    if (l.conversationID !== null) {
      const pair = l.conversationID + ":" + l.inquiryID;
      if (messages.has(pair) && messages.get(pair) !== l.messageState) return;
      messages.set(pair, l.messageState);
      if (l.messageState === "available") {
        if (readable.has(l.conversationID) && readable.get(l.conversationID) !== l.inquiryID)
          return;
        readable.set(l.conversationID, l.inquiryID);
      }
    }
    const prior = inquiries.get(l.inquiryID);
    if (prior && !same(prior, l.caseIDs)) return;
    inquiries.set(l.inquiryID, l.caseIDs);
    for (const c of l.caseIDs) {
      if (cases.has(c) && cases.get(c) !== l.inquiryID) return;
      cases.set(c, l.inquiryID);
    }
  }
  return same(p.cases, [...cases.keys()]) ? p : undefined;
}
export function cutoverViewCount(p: CutoverPreview): number {
  return new Set(p.links.map((l) => l.inquiryID)).size + p.cases.length;
}

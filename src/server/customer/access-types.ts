import type { PayloadRequest } from "payload";
export type TxReq = Partial<PayloadRequest>;
export type { StaffAccessActor } from "../../lib/customer-access";

export type LegacyCoverage = {
  legacyLinkID: number;
  sourceDigest: string;
  inquiryID: number;
  caseIDs: number[];
  conversationID: number | null;
  messageState: "available" | "unavailable";
};
export type CutoverBlock = {
  code: "inactive-account" | "invalid-source" | "capacity" | "track-conflict";
  referenceID: number | null;
};
export type CutoverPreview = {
  customerID: number;
  expectedTrack: "legacy";
  baselineDigest: string;
  asOf: string;
  links: LegacyCoverage[];
  cases: number[];
  reviewCases: number[];
  blocked: CutoverBlock[];
};

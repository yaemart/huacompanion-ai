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

export type CutoverCommand = {
  action: "apply-cutover";
  operationKey: string;
  expectedActorID: number;
  customerID: number;
  baselineDigest: string;
  reason: string;
  confirmations: { caseID: number; evidence: string }[];
};
export type CutoverReceipt = {
  customerID: number;
  cutoverID: number;
  revision: number;
  importedViews: number;
  confirmedCases: number;
  reviewCases: number[];
  replayed: boolean;
};
export type ImportedCoverage = LegacyCoverage & { sourceIDs: number[] };

export type AccessInquiryView = {
  id: number;
  reference: string;
  status: string;
  stage: string;
  messageState: "available" | "unavailable" | "none";
};
export type AccessMessageView = { id: number; text: string; author: string; createdAt: string };

export type ImportedRevokeCommand = {
  action: "revoke-imported-link";
  customerID: number;
  legacyLinkID: number;
  expectedDigest: string;
  operationKey: string;
  expectedActorID: number;
  reason: string;
};

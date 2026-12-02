import type { AccessDraft } from "./access-draft.ts";
import { parseCutoverPreview, cutoverViewCount } from "./cutover-preview.ts";
import { validAccessEvidence } from "../../lib/customer-access.ts";
export type CutoverSnapshot = {
  version: 1;
  customerID: number;
  baselineDigest: string;
  inquiryIDs: number[];
  caseIDs: number[];
  importedViews: number;
  reviewCases: number[];
};
const fields = (v: unknown, names: string[]): v is Record<string, unknown> =>
  !!v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  Object.keys(v).sort().join() === [...names].sort().join();
const id = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 2147483647;
const ids = (v: unknown, cap: number): v is number[] =>
  Array.isArray(v) && v.length <= cap && v.every(id) && new Set(v).size === v.length;
const same = (a: number[], b: number[]) => a.length === b.length && a.every((v) => b.includes(v));
export function validCutoverSnapshot(
  value: unknown,
  body: Record<string, unknown>,
): value is CutoverSnapshot {
  if (
    !fields(value, [
      "version",
      "customerID",
      "baselineDigest",
      "inquiryIDs",
      "caseIDs",
      "importedViews",
      "reviewCases",
    ]) ||
    value.version !== 1 ||
    !id(value.customerID) ||
    value.customerID !== body.customerID ||
    typeof value.baselineDigest !== "string" ||
    !/^[0-9a-f]{64}$/.test(value.baselineDigest) ||
    value.baselineDigest !== body.baselineDigest ||
    !ids(value.inquiryIDs, 100) ||
    !ids(value.caseIDs, 200) ||
    !ids(value.reviewCases, 200) ||
    value.importedViews !== value.inquiryIDs.length + value.caseIDs.length ||
    (!value.inquiryIDs.length && value.caseIDs.length > 0) ||
    !Array.isArray(body.confirmations)
  )
    return false;
  const confirmed = body.confirmations,
    cases = value.caseIDs;
  return (
    confirmed.every(
      (c) =>
        fields(c, ["caseID", "evidence"]) &&
        id(c.caseID) &&
        cases.includes(c.caseID) &&
        validAccessEvidence(c.evidence),
    ) &&
    new Set(confirmed.map((c) => c.caseID)).size === confirmed.length &&
    same(
      value.reviewCases,
      cases.filter((c) => !confirmed.some((v) => v.caseID === c)),
    )
  );
}
export function buildCutoverIntent(
  staffID: number,
  customerID: number,
  raw: unknown,
  reason: string,
  confirmations: { caseID: number; evidence: string }[],
) {
  const p = parseCutoverPreview(raw, customerID);
  if (!p || p.blocked.length || !id(staffID) || !validAccessEvidence(reason))
    throw Error("转换准备无效，请重新预检。");
  const input = {
    action: "apply-cutover",
    expectedActorID: staffID,
    customerID,
    baselineDigest: p.baselineDigest,
    reason: reason.trim(),
    confirmations: structuredClone(confirmations),
  };
  const cutover: CutoverSnapshot = {
    version: 1,
    customerID,
    baselineDigest: p.baselineDigest,
    inquiryIDs: [...new Set(p.links.map((l) => l.inquiryID))].sort((a, b) => a - b),
    caseIDs: [...p.cases].sort((a, b) => a - b),
    importedViews: cutoverViewCount(p),
    reviewCases: p.cases
      .filter((c) => !confirmations.some((v) => v.caseID === c))
      .sort((a, b) => a - b),
  };
  if (!validCutoverSnapshot(cutover, input)) throw Error("转换准备无效，请核对逐单证据。");
  return { input, cutover };
}
export function cutoverRetry(
  raw: unknown,
  customerID: number,
  saved: CutoverSnapshot | undefined,
  state: string,
): boolean | undefined {
  const p = parseCutoverPreview(raw, customerID);
  if (!p || p.blocked.some((b) => b.code === "track-conflict" && b.referenceID !== customerID))
    return;
  if (!saved) return false;
  if (p.blocked.length)
    return state === "unknown" && p.blocked.length === 1 && p.blocked[0].code === "track-conflict";
  if (p.baselineDigest !== saved.baselineDigest) return state === "unknown";
  if (
    !same(p.cases, saved.caseIDs) ||
    !same([...new Set(p.links.map((l) => l.inquiryID))], saved.inquiryIDs) ||
    cutoverViewCount(p) !== saved.importedViews
  )
    return;
  return true;
}

export async function cutoverIntegrity(d: AccessDraft): Promise<string> {
  const original = [d.staffID, d.customerID, d.target, d.operationKey, d.body, d.cutover];
  const bytes = new TextEncoder().encode(
    JSON.stringify(d.imported ? [...original, d.imported] : original),
  );
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, "0")).join("");
}

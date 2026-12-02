import { validImportedDraft, importedReceipt, type ImportedPreview } from "./imported-revoke.ts";
import { validCutoverSnapshot, type CutoverSnapshot } from "./cutover-draft.ts";
import {
  parseGrantCommand,
  validAccessEvidence,
  type AccessTarget,
} from "../../lib/customer-access.ts";
export type ExpectedAccessReceipt = {
  changedCount: number;
  revisions: { view: number; confirm: number };
};
export type AccessDraft = {
  imported?: ImportedPreview;
  cutover?: CutoverSnapshot;
  cutoverSeal?: string;
  expectedReceipt?: ExpectedAccessReceipt;
  staffID: number;
  customerID: number;
  target: AccessTarget;
  operationKey: string;
  body: string;
  state: "editing" | "pending" | "unknown";
};
const integer = (v: unknown, min = 1): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= 2147483647;
const revision = (v: unknown, min = 0): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min;
const fields = (v: unknown, names: string[]): v is Record<string, unknown> =>
  !!v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  Object.keys(v).sort().join() === names.sort().join();
const target = (v: unknown): v is AccessTarget =>
  fields(v, ["kind", "id"]) && (v.kind === "inquiry" || v.kind === "service-case") && integer(v.id);
function validBody(b: Record<string, unknown>, d: AccessDraft): boolean {
  if (
    b.expectedActorID !== d.staffID ||
    b.customerID !== d.customerID ||
    b.operationKey !== d.operationKey
  )
    return false;
  if (b.action === "revoke-imported-link")
    return validImportedDraft(d, b) && validAccessEvidence(b.reason);
  if (b.action === "apply-cutover")
    return (
      fields(b, [
        "action",
        "expectedActorID",
        "customerID",
        "operationKey",
        "baselineDigest",
        "reason",
        "confirmations",
      ]) &&
      typeof b.baselineDigest === "string" &&
      /^[0-9a-f]{64}$/.test(b.baselineDigest) &&
      validAccessEvidence(b.reason) &&
      Array.isArray(b.confirmations) &&
      b.confirmations.length <= 200 &&
      b.confirmations.every(
        (c) =>
          fields(c, ["caseID", "evidence"]) && integer(c.caseID) && validAccessEvidence(c.evidence),
      ) &&
      new Set(b.confirmations.map((c) => c.caseID)).size === b.confirmations.length
    );
  const parsed = parseGrantCommand(b);
  return (
    parsed.target.kind === d.target.kind &&
    parsed.target.id === d.target.id &&
    [parsed.expected.view, parsed.expected.confirm].every((v) => revision(v)) &&
    (parsed.action !== "revoke-source" || integer(parsed.sourceID)) &&
    (parsed.action !== "grant" ||
      parsed.origin.kind === "independent" ||
      (integer(parsed.origin.linkID) && integer(parsed.origin.linkRevision)))
  );
}
export function beginAccessDraft(
  staffID: number,
  customerID: number,
  t: AccessTarget,
  input: Record<string, unknown>,
  operationKey: string,
  expectedReceipt?: ExpectedAccessReceipt,
  cutover?: CutoverSnapshot,
  imported?: ImportedPreview,
): AccessDraft {
  const d: AccessDraft = {
    staffID,
    customerID,
    target: { ...t },
    operationKey,
    body: JSON.stringify({ ...input, operationKey }),
    state: "pending",
    ...(imported === undefined ? {} : { imported: structuredClone(imported) }),
    ...(cutover === undefined ? {} : { cutover: structuredClone(cutover) }),
    ...(expectedReceipt === undefined ? {} : { expectedReceipt: structuredClone(expectedReceipt) }),
  };
  if (!restoreAccessDraft(JSON.stringify(d), staffID, t)) throw Error("授权草稿无效");
  return d;
}
export function restoreAccessDraft(
  raw: string | null,
  staffID: number,
  expectedTarget: AccessTarget,
): AccessDraft | undefined {
  try {
    if (!raw || raw.length > 48000) return;
    const d = JSON.parse(raw) as AccessDraft;
    if (
      !fields(d, [
        "staffID",
        "customerID",
        "target",
        "operationKey",
        "body",
        "state",
        ...(Object.hasOwn(d, "imported") ? ["imported"] : []),
        ...(Object.hasOwn(d, "cutoverSeal") ? ["cutoverSeal"] : []),
        ...(Object.hasOwn(d, "cutover") ? ["cutover"] : []),
        ...(Object.hasOwn(d, "expectedReceipt") ? ["expectedReceipt"] : []),
      ]) ||
      !integer(d.staffID) ||
      d.staffID !== staffID ||
      !integer(d.customerID) ||
      !target(d.target) ||
      !target(expectedTarget) ||
      d.target.kind !== expectedTarget.kind ||
      d.target.id !== expectedTarget.id ||
      typeof d.operationKey !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        d.operationKey,
      ) ||
      !["editing", "pending", "unknown"].includes(d.state) ||
      typeof d.body !== "string" ||
      new TextEncoder().encode(d.body).length > 16384
    )
      return;
    const b = JSON.parse(d.body);
    if (!b || typeof b !== "object" || Array.isArray(b) || !validBody(b, d)) return;
    if (Object.hasOwn(d, "imported") && b.action !== "revoke-imported-link") return;
    if (
      Object.hasOwn(d, "cutover") &&
      (b.action !== "apply-cutover" || !validCutoverSnapshot(d.cutover, b))
    )
      return;
    if (
      Object.hasOwn(d, "cutoverSeal") &&
      (!(d.cutover || d.imported) ||
        typeof d.cutoverSeal !== "string" ||
        !/^[0-9a-f]{64}$/.test(d.cutoverSeal))
    )
      return;
    if (Object.hasOwn(d, "expectedReceipt")) {
      const e = d.expectedReceipt,
        legacy = { ...d };
      delete legacy.expectedReceipt;
      if (
        (b.action !== "revoke-source" && b.action !== "revoke-capability") ||
        !fields(e, ["changedCount", "revisions"]) ||
        !validAccessReceipt(legacy, {
          ...e,
          customerID: d.customerID,
          target: d.target,
          replayed: false,
        })
      )
        return;
    }
    return { ...d, state: d.state === "pending" ? "unknown" : d.state };
  } catch {
    return;
  }
}
export function settleAccessDraft(
  d: AccessDraft,
  status: number | undefined,
  receipt: boolean,
): AccessDraft | undefined {
  if (status === 401 || status === 403 || (status === 200 && receipt)) return;
  return {
    ...d,
    state:
      d.state === "unknown" ||
      status === undefined ||
      !Number.isInteger(status) ||
      status >= 500 ||
      status < 400
        ? "unknown"
        : "editing",
  };
}
export function validAccessReceipt(d: AccessDraft, value: unknown): boolean {
  const b = JSON.parse(d.body);
  if (b.action === "revoke-imported-link") return importedReceipt(d, value);
  if (b.action === "apply-cutover") {
    if (
      !fields(value, [
        "customerID",
        "cutoverID",
        "revision",
        "importedViews",
        "confirmedCases",
        "reviewCases",
        "replayed",
      ])
    )
      return false;
    return (
      !!d.cutover &&
      validCutoverSnapshot(d.cutover, b) &&
      value.customerID === d.customerID &&
      integer(value.cutoverID) &&
      value.revision === 1 &&
      value.importedViews === d.cutover.importedViews &&
      value.confirmedCases === b.confirmations.length &&
      typeof value.replayed === "boolean" &&
      Array.isArray(value.reviewCases) &&
      value.reviewCases.length === d.cutover.reviewCases.length &&
      new Set(value.reviewCases).size === value.reviewCases.length &&
      value.reviewCases.every((v) => integer(v) && d.cutover!.reviewCases.includes(v))
    );
  }
  if (
    !fields(value, ["customerID", "target", "revisions", "changedCount", "replayed"]) ||
    !target(value.target) ||
    !fields(value.revisions, ["view", "confirm"])
  )
    return false;
  const slot = b.capability === "view" ? "view" : "confirm";
  const other = slot === "view" ? "confirm" : "view";
  const cascade =
    b.action !== "grant" &&
    d.target.kind === "service-case" &&
    b.capability === "view" &&
    b.expected.confirm > 0;
  const otherChanged = value.revisions[other] !== b.expected[other];
  return (
    (!d.expectedReceipt ||
      (value.changedCount === d.expectedReceipt.changedCount &&
        value.revisions.view === d.expectedReceipt.revisions.view &&
        value.revisions.confirm === d.expectedReceipt.revisions.confirm)) &&
    value.customerID === d.customerID &&
    value.target.kind === d.target.kind &&
    value.target.id === d.target.id &&
    revision(value.revisions.view, 1) &&
    revision(value.revisions.confirm, b.capability === "confirm-quote" ? 1 : 0) &&
    (d.target.kind !== "inquiry" || value.revisions.confirm === 0) &&
    value.revisions[slot] === b.expected[slot] + 1 &&
    [b.expected[other], ...(cascade ? [b.expected[other] + 1] : [])].includes(
      value.revisions[other],
    ) &&
    integer(value.changedCount) &&
    (b.action !== "grant" || value.changedCount === 1) &&
    (!otherChanged || (cascade && value.changedCount >= 2)) &&
    (b.action !== "revoke-source" || otherChanged || value.changedCount === 1) &&
    typeof value.replayed === "boolean"
  );
}

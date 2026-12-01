import {
  parseGrantCommand,
  validAccessEvidence,
  type AccessTarget,
} from "../../lib/customer-access.ts";
export type AccessDraft = {
  staffID: number;
  customerID: number;
  target: AccessTarget;
  operationKey: string;
  body: string;
  state: "editing" | "pending" | "unknown";
};
const integer = (v: unknown, min = 1): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= 2147483647;
const fields = (v: unknown, names: string[]): v is Record<string, unknown> =>
  !!v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  Object.keys(v).sort().join() === names.sort().join();
const target = (v: unknown): v is AccessTarget =>
  fields(v, ["kind", "id"]) &&
  ["inquiry", "service-case"].includes(String(v.kind)) &&
  integer(v.id);
function validBody(b: Record<string, unknown>, d: AccessDraft): boolean {
  if (
    b.expectedActorID !== d.staffID ||
    b.customerID !== d.customerID ||
    b.operationKey !== d.operationKey
  )
    return false;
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
    [parsed.expected.view, parsed.expected.confirm].every((v) => integer(v, 0)) &&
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
): AccessDraft {
  const d: AccessDraft = {
    staffID,
    customerID,
    target: { ...t },
    operationKey,
    body: JSON.stringify({ ...input, operationKey }),
    state: "pending",
  };
  if (!restoreAccessDraft(JSON.stringify(d), staffID)) throw Error("授权草稿无效");
  return d;
}
export function restoreAccessDraft(raw: string | null, staffID: number): AccessDraft | undefined {
  try {
    if (!raw || raw.length > 48000) return;
    const d = JSON.parse(raw) as AccessDraft;
    if (
      !fields(d, ["staffID", "customerID", "target", "operationKey", "body", "state"]) ||
      !integer(d.staffID) ||
      d.staffID !== staffID ||
      !integer(d.customerID) ||
      !target(d.target) ||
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
      value.customerID === d.customerID &&
      integer(value.cutoverID) &&
      integer(value.revision) &&
      integer(value.importedViews, 0) &&
      value.confirmedCases === b.confirmations.length &&
      typeof value.replayed === "boolean" &&
      Array.isArray(value.reviewCases) &&
      value.reviewCases.every(
        (v) => integer(v) && !b.confirmations.some((c: { caseID: number }) => c.caseID === v),
      ) &&
      new Set(value.reviewCases).size === value.reviewCases.length
    );
  }
  if (
    !fields(value, ["customerID", "target", "revisions", "changedCount", "replayed"]) ||
    !target(value.target) ||
    !fields(value.revisions, ["view", "confirm"])
  )
    return false;
  return (
    value.customerID === d.customerID &&
    value.target.kind === d.target.kind &&
    value.target.id === d.target.id &&
    integer(value.revisions.view, 0) &&
    integer(value.revisions.confirm, 0) &&
    value.revisions.view >= b.expected.view &&
    value.revisions.confirm >= b.expected.confirm &&
    integer(value.changedCount, 0) &&
    typeof value.replayed === "boolean"
  );
}

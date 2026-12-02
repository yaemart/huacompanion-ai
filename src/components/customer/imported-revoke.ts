import type { AccessDraft } from "./access-draft.ts";
import type { AccessTarget } from "../../lib/customer-access.ts";
export type ImportedPreview = {
  customerID: number;
  legacyLinkID: number;
  expectedDigest: string;
  changedCount: number;
  targets: (AccessTarget & {
    changedCount: number;
    viewRemains: boolean;
    confirmRemains: boolean;
    confirmCascades: boolean;
    revisions: { view: number; confirm: number };
  })[];
};
const fields = (v: unknown, keys: string[]): v is Record<string, unknown> =>
  !!v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  Object.keys(v).sort().join() === [...keys].sort().join();
const count = (v: unknown, min = 0): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min;
const id = (v: unknown): v is number => count(v, 1) && v <= 2147483647;
export function parseImportedPreview(
  raw: unknown,
  customerID: number,
): ImportedPreview | undefined {
  if (
    !fields(raw, ["customerID", "legacyLinkID", "expectedDigest", "changedCount", "targets"]) ||
    !id(raw.customerID) ||
    raw.customerID !== customerID ||
    !id(raw.legacyLinkID) ||
    typeof raw.expectedDigest !== "string" ||
    !/^[0-9a-f]{64}$/.test(raw.expectedDigest) ||
    !count(raw.changedCount) ||
    !Array.isArray(raw.targets) ||
    raw.targets.length > 201
  )
    return;
  let total = 0;
  const seen = new Set<string>();
  for (const t of raw.targets) {
    if (
      !fields(t, [
        "kind",
        "id",
        "changedCount",
        "viewRemains",
        "confirmRemains",
        "confirmCascades",
        "revisions",
      ]) ||
      (t.kind !== "inquiry" && t.kind !== "service-case") ||
      !id(t.id) ||
      !count(t.changedCount, 1) ||
      ![t.viewRemains, t.confirmRemains, t.confirmCascades].every((v) => typeof v === "boolean") ||
      !fields(t.revisions, ["view", "confirm"]) ||
      !count(t.revisions.view, 1) ||
      !count(t.revisions.confirm) ||
      (t.confirmRemains && (!t.viewRemains || t.revisions.confirm < 1)) ||
      t.changedCount > 1 !== t.confirmCascades ||
      (t.confirmCascades &&
        (t.viewRemains || t.confirmRemains || t.changedCount < 2 || t.revisions.confirm < 1)) ||
      (t.kind === "inquiry" && (t.confirmCascades || t.confirmRemains || t.revisions.confirm !== 0))
    )
      return;
    const key = t.kind + ":" + t.id;
    if (seen.has(key)) return;
    seen.add(key);
    total += t.changedCount;
  }
  return total === raw.changedCount && raw.targets.filter((t) => t.kind === "inquiry").length <= 1
    ? (raw as ImportedPreview)
    : undefined;
}
export function validImportedDraft(d: AccessDraft, b: Record<string, unknown>) {
  const p = parseImportedPreview(d.imported, d.customerID);
  return (
    !!p &&
    p.changedCount > 0 &&
    p.legacyLinkID === b.legacyLinkID &&
    p.expectedDigest === b.expectedDigest &&
    fields(b, [
      "action",
      "customerID",
      "legacyLinkID",
      "expectedDigest",
      "operationKey",
      "expectedActorID",
      "reason",
    ]) &&
    p.targets.some((t) => t.kind === d.target.kind && t.id === d.target.id)
  );
}
export function importedReceipt(d: AccessDraft, value: unknown) {
  const p = d.imported;
  return (
    !!p &&
    Array.isArray(value) &&
    value.length === p.targets.length &&
    new Set(value.map((r) => r?.target?.kind + ":" + r?.target?.id)).size === value.length &&
    value.every((r) => {
      if (
        !fields(r, ["customerID", "target", "revisions", "changedCount", "replayed"]) ||
        r.customerID !== d.customerID ||
        typeof r.replayed !== "boolean" ||
        !fields(r.target, ["kind", "id"]) ||
        !fields(r.revisions, ["view", "confirm"])
      )
        return false;
      const { target, revisions } = r;
      return p.targets.some(
        (t) =>
          target.kind === t.kind &&
          target.id === t.id &&
          r.changedCount === t.changedCount &&
          revisions.view === t.revisions.view &&
          revisions.confirm === t.revisions.confirm,
      );
    })
  );
}

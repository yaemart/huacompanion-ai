import type { AccessTarget } from "../../lib/customer-access.ts";
import { beginAccessDraft } from "./access-draft.ts";
import { grantBasis } from "./grant-input.ts";
export type CrmGrantSource = { target: AccessTarget; linkID: number; linkRevision: number };
export function crmSource(raw: unknown, target: AccessTarget): CrmGrantSource | undefined {
  const source = (raw as { crmSource?: unknown } | undefined)?.crmSource;
  if (source === null || source === undefined) return;
  const s = source as CrmGrantSource;
  if (
    !s ||
    Object.keys(s).sort().join() !== "linkID,linkRevision,target" ||
    !s.target ||
    Object.keys(s.target).sort().join() !== "id,kind" ||
    s.target.id !== target.id ||
    s.target.kind !== target.kind ||
    ![s.linkID, s.linkRevision].every((v) => Number.isInteger(v) && v > 0 && v <= 2147483647)
  )
    throw Error("CRM来源暂不可用，请重新核对。");
  return { ...s, target: { ...s.target } };
}
export function crmGrant(
  staffID: number,
  customerID: number,
  target: AccessTarget,
  raw: unknown,
  fields: {
    source: string;
    capability: string;
    reason: string;
    evidence: string;
    representative: boolean;
    acknowledged: boolean;
  },
) {
  const source = crmSource(raw, target),
    basis = grantBasis(raw);
  if (
    !source ||
    fields.source !== source.linkID + ":" + source.linkRevision ||
    !fields.acknowledged ||
    !["view", "confirm-quote"].includes(fields.capability) ||
    (fields.capability === "confirm-quote" &&
      (target.kind !== "service-case" || !basis.capabilities.view || !fields.representative))
  )
    throw Error("请明确选择当前CRM来源并核对能力及代表权限。");
  const input = {
    action: "grant",
    expectedActorID: staffID,
    customerID,
    target: { ...target },
    expected: basis.revisions,
    capability: fields.capability,
    origin: { kind: "crm-link", linkID: source.linkID, linkRevision: source.linkRevision },
    reason: fields.reason.trim(),
    evidence: fields.evidence.trim(),
  };
  beginAccessDraft(staffID, customerID, target, input, "11111111-1111-4111-8111-111111111111");
  return input;
}

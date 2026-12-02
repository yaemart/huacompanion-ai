import type { ImportedPreview } from "./imported-revoke.ts";
import type { AccessTarget } from "../../lib/customer-access.ts";
import { beginAccessDraft, type ExpectedAccessReceipt } from "./access-draft.ts";
export type GrantBasis = {
  revisions: { view: number; confirm: number };
  capabilities: { view: boolean; confirm: boolean };
};
export function grantBasis(value: unknown): GrantBasis {
  const fail = (): never => {
    throw Error("授权依据暂不可用，请重新核对。");
  };
  if (!value || typeof value !== "object") return fail();
  const { revisions, capabilities } = value as GrantBasis;
  for (const part of [revisions, capabilities])
    if (!part || Object.keys(part).sort().join() !== "confirm,view") return fail();
  if (
    ![revisions.view, revisions.confirm].every((v) => Number.isSafeInteger(v) && v >= 0) ||
    typeof capabilities.view !== "boolean" ||
    typeof capabilities.confirm !== "boolean" ||
    (capabilities.view && revisions.view === 0) ||
    (capabilities.confirm && (!capabilities.view || revisions.confirm === 0))
  )
    return fail();
  return { revisions: { ...revisions }, capabilities: { ...capabilities } };
}
export function independentGrant(
  staffID: number,
  customerID: number,
  target: AccessTarget,
  raw: unknown,
  fields: {
    capability: string;
    reason: string;
    evidence: string;
    independent: boolean;
    representative: boolean;
  },
): Record<string, unknown> {
  const basis = grantBasis(raw);
  if (
    !fields.independent ||
    !["view", "confirm-quote"].includes(fields.capability) ||
    (fields.capability === "confirm-quote" &&
      (target.kind !== "service-case" || !basis.capabilities.view || !fields.representative))
  )
    throw Error("请选择能力并明确核对独立授权及代表权限。");
  const input = {
    action: "grant",
    expectedActorID: staffID,
    customerID,
    target: { ...target },
    expected: basis.revisions,
    capability: fields.capability,
    origin: { kind: "independent" },
    reason: fields.reason.trim(),
    evidence: fields.evidence.trim(),
  };
  beginAccessDraft(staffID, customerID, target, input, "11111111-1111-4111-8111-111111111111");
  return input;
}

export type SubmitGrant = (
  customerID: number,
  input: Record<string, unknown>,
  started?: (key: string) => void,
  expectedReceipt?: ExpectedAccessReceipt,
  imported?: ImportedPreview,
) => Promise<boolean>;

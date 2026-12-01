import type { AccessTarget } from "../../lib/customer-access.ts";
import type { StaffGrantView } from "../../server/customer/access-staff.ts";
import { beginAccessDraft } from "./access-draft.ts";
import { grantBasis } from "./grant-input.ts";
export type RevokeFields = { action: string; capability: string; sourceID: string; reason: string };
export function revocation(
  staffID: number,
  customerID: number,
  target: AccessTarget,
  raw: unknown,
  fields: RevokeFields & { acknowledged: boolean },
) {
  const basis = grantBasis(raw);
  const page = raw as { activeSources: { view: number; confirm: number }; docs: StaffGrantView[] };
  const counts = page.activeSources;
  if (
    !counts ||
    Object.keys(counts).sort().join() !== "confirm,view" ||
    ![counts.view, counts.confirm].every((v) => Number.isSafeInteger(v) && v >= 0) ||
    (counts.view > 0 && !basis.revisions.view) ||
    (counts.confirm > 0 && !basis.revisions.confirm) ||
    basis.capabilities.view !== counts.view > 0 ||
    basis.capabilities.confirm !== (counts.view > 0 && counts.confirm > 0) ||
    !fields.acknowledged ||
    !["revoke-source", "revoke-capability"].includes(fields.action) ||
    !["view", "confirm-quote"].includes(fields.capability)
  )
    throw Error("请重新核对撤销范围和影响。");
  const slot = fields.capability === "view" ? "view" : "confirm";
  if (!counts[slot]) throw Error("当前没有可撤销的来源。");
  const chosen = Array.isArray(page.docs)
    ? page.docs.filter((s) => String(s.sourceID) === fields.sourceID)
    : [];
  const source = chosen[0];
  if (
    fields.action === "revoke-source" &&
    (chosen.length !== 1 ||
      source.revokedAt !== null ||
      source.capability !== fields.capability ||
      source.revision !== basis.revisions[slot] ||
      !["independent", "crm-link", "legacy-import"].includes(source.kind) ||
      ![source.sourceID, source.grantID].every(
        (v) => Number.isInteger(v) && v > 0 && v <= 2147483647,
      ))
  )
    throw Error("请选择当前页有效且版本一致的来源。");
  const input = {
    action: fields.action,
    expectedActorID: staffID,
    customerID,
    target: { ...target },
    expected: basis.revisions,
    capability: fields.capability,
    reason: fields.reason.trim(),
    ...(fields.action === "revoke-source" ? { sourceID: source.sourceID } : {}),
  };
  const removed = { view: 0, confirm: 0 };
  removed[slot] = fields.action === "revoke-source" ? 1 : counts[slot];
  if (slot === "view" && removed.view === counts.view) removed.confirm = counts.confirm;
  const expectedReceipt = {
    changedCount: removed.view + removed.confirm,
    revisions: { ...basis.revisions },
  };
  expectedReceipt.revisions[slot]++;
  if (slot === "view" && removed.confirm) expectedReceipt.revisions.confirm++;
  beginAccessDraft(
    staffID,
    customerID,
    target,
    input,
    "11111111-1111-4111-8111-111111111111",
    expectedReceipt,
  );
  const view = counts.view > removed.view;
  return {
    input,
    expectedReceipt,
    removed,
    remaining: { view, confirm: view && counts.confirm > removed.confirm },
  };
}

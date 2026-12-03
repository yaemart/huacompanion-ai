import { accessRows } from "./business-projection";
import type { Payload, Where } from "payload";
import { relationID, type Staff } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import {
  canonicalAccessBody,
  parseGrantCommand,
  type GrantCommand,
  type GrantReceipt,
  type StaffAccessActor,
} from "../../lib/customer-access";
import { customerAccessReleased } from "./access-release";
import { customerAccessWriteToken } from "./access-trusted";
import { accessTransaction } from "./access-transaction";
import { currentAccessStaff, requireAccessTarget } from "./access-auth";
import { accessTrack } from "./access-read";
import { readAccessReceipt, writeAccessReceipt } from "./access-receipt";
import type { TxReq } from "./access-types";
async function requireGrantAccount(p: Payload, customerID: number, req: TxReq) {
  const account = await p.findByID({
    collection: "customer-accounts",
    id: customerID,
    depth: 0,
    req,
    disableErrors: true,
  });
  if (!account?.active || !account.verifiedAt) throw new CrmError("客户不可用", 404);
  if ((await accessTrack(p, customerID, req)) !== "v1") throw new CrmError("请先核对旧授权", 409);
}
export async function mutateGrantWithinTransaction(
  p: Payload,
  staff: NonNullable<Staff>,
  command: GrantCommand,
  req: TxReq,
): Promise<Omit<GrantReceipt, "replayed">> {
  const target = await requireAccessTarget(p, staff, command.target, req);
  if (command.action === "grant") await requireGrantAccount(p, command.customerID, req);
  else if ((await accessTrack(p, command.customerID, req)) !== "v1")
    throw new CrmError("请先核对旧授权", 409);
  const targetField = command.target.kind === "inquiry" ? "inquiry" : "serviceCase";
  const where: Where = {
    customer: { equals: command.customerID },
    targetKind: { equals: command.target.kind },
    [targetField]: { equals: command.target.id },
  };
  const slots = await accessRows(p, "customer-business-grants", where, req);
  const view = slots.find((s) => s.capability === "view"),
    confirm = slots.find((s) => s.capability === "confirm-quote");
  const revisions = { view: view?.revision ?? 0, confirm: confirm?.revision ?? 0 };
  if (revisions.view !== command.expected.view || revisions.confirm !== command.expected.confirm)
    throw new CrmError("授权版本已变化", 409);
  const current = command.capability === "view" ? view : confirm;
  const active = (id: number) =>
    accessRows(
      p,
      "customer-grant-sources",
      { and: [{ grant: { equals: id } }, { revokedAt: { exists: false } }] },
      req,
    );
  const context = { ...req.context, customerAccessWriteToken };
  const bump = (slot: (typeof slots)[number]) =>
    p.update({
      collection: "customer-business-grants",
      id: slot.id,
      context,
      req,
      data: { revision: slot.revision + 1 },
    });
  let changedCount = 0;
  if (command.action === "grant") {
    if (command.capability === "confirm-quote" && (!view || !(await active(view.id)).length))
      throw new CrmError("须先授予查看", 409);
    if (command.origin.kind === "crm-link") {
      const link = await p.findByID({
        collection: "crm-inquiry-links",
        id: command.origin.linkID,
        depth: 0,
        req,
        disableErrors: true,
      });
      if (
        !link ||
        !link.active ||
        link.revision !== command.origin.linkRevision ||
        Number(relationID(link.inquiry)) !== target.inquiryID
      )
        throw new CrmError("客户关联不可用", 404);
    }
    const sources = current ? await active(current.id) : [];
    if (
      sources.some(
        (s) =>
          s.kind === command.origin.kind &&
          (s.kind === "independent" ||
            (command.origin.kind === "crm-link" &&
              Number(relationID(s.crmLink)) === command.origin.linkID &&
              s.crmLinkRevision === command.origin.linkRevision)),
      )
    )
      throw new CrmError("授权已存在", 409);
    const slot = current
      ? await bump(current)
      : await p.create({
          collection: "customer-business-grants",
          context,
          req,
          data: {
            customer: command.customerID,
            targetKind: command.target.kind,
            ...(command.target.kind === "inquiry"
              ? { inquiry: command.target.id }
              : { serviceCase: command.target.id }),
            capability: command.capability,
            revision: 1,
          },
        });
    await p.create({
      collection: "customer-grant-sources",
      context,
      req,
      data: {
        grant: slot.id,
        kind: command.origin.kind,
        ...(command.origin.kind === "crm-link"
          ? { crmLink: command.origin.linkID, crmLinkRevision: command.origin.linkRevision }
          : {}),
        evidence: command.evidence,
        reason: command.reason,
        createdBy: Number(staff.id),
        grantedAt: new Date().toISOString(),
      },
    });
    revisions[command.capability === "view" ? "view" : "confirm"] = slot.revision;
    changedCount = 1;
  } else {
    if (!current) throw new CrmError("授权不可用", 404);
    const all = await active(current.id);
    const chosen =
      command.action === "revoke-source" ? all.filter((s) => s.id === command.sourceID) : all;
    if (command.action === "revoke-source" && !chosen.length) throw new CrmError("来源不可用", 404);
    if (!chosen.length) throw new CrmError("无需变更", 409);
    const revoke = async (s: (typeof all)[number]) => {
      await p.update({
        collection: "customer-grant-sources",
        id: s.id,
        context,
        req,
        data: {
          revokedBy: Number(staff.id),
          revokedAt: new Date().toISOString(),
          revocationReason: command.reason,
        },
      });
      changedCount++;
    };
    for (const source of chosen) await revoke(source);
    await bump(current);
    revisions[command.capability === "view" ? "view" : "confirm"]++;
    if (command.capability === "view" && chosen.length === all.length && confirm) {
      const confirmations = await active(confirm.id);
      for (const source of confirmations) await revoke(source);
      if (confirmations.length) {
        await bump(confirm);
        revisions.confirm++;
      }
    }
  }
  await p.create({
    collection: "audit-events",
    req,
    data: {
      entity: "customer-access",
      recordId: String(command.customerID),
      action: command.action,
      actor: Number(staff.id),
      fields: "authorization",
      after: { target: command.target, capability: command.capability, revisions, changedCount },
    },
  });
  return { customerID: command.customerID, target: command.target, revisions, changedCount };
}
export async function customerGrantAction(
  p: Payload,
  actor: StaffAccessActor,
  raw: unknown,
): Promise<GrantReceipt> {
  if (!(await customerAccessReleased(p))) throw new CrmError("授权功能尚未开放", 503);
  return accessTransaction(p, "write", async (req) => {
    if (!(await customerAccessReleased(p, req))) throw new CrmError("授权功能尚未开放", 503);
    return executeGrantWithinTransaction(p, actor, raw, req);
  });
}
/** Caller supplies an existing accessTransaction; product callers use the release-gated wrapper. */
export async function executeGrantWithinTransaction(
  p: Payload,
  actor: StaffAccessActor,
  raw: unknown,
  req: TxReq,
): Promise<GrantReceipt> {
  const command = parseGrantCommand(raw);
  const staff = await currentAccessStaff(p, actor, req);
  if (Number(staff.id) !== command.expectedActorID) throw new CrmError("发起身份已变化", 403);
  await requireAccessTarget(p, staff, command.target, req);
  await requireGrantAccount(p, command.customerID, req);
  const canonical = canonicalAccessBody(command);
  const principal = { kind: "staff" as const, id: Number(staff.id) };
  const prior = await readAccessReceipt(p, principal, command.operationKey, canonical, req);
  if (prior !== null) {
    const r = prior as Omit<GrantReceipt, "replayed">;
    const keys = (value: unknown, names: string[]) =>
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).sort().join() === names.sort().join();
    const slot = command.capability === "view" ? "view" : "confirm";
    const other = slot === "view" ? "confirm" : "view";
    const cascade =
      command.action !== "grant" &&
      command.target.kind === "service-case" &&
      command.capability === "view" &&
      command.expected.confirm > 0;
    const otherRevision = r.revisions?.[other];
    const otherChanged = otherRevision !== command.expected[other];
    if (
      !keys(r, ["customerID", "target", "revisions", "changedCount"]) ||
      !keys(r.target, ["kind", "id"]) ||
      !keys(r.revisions, ["view", "confirm"]) ||
      r.customerID !== command.customerID ||
      r.target.kind !== command.target.kind ||
      r.target.id !== command.target.id ||
      !Number.isSafeInteger(r.changedCount) ||
      r.changedCount < 1 ||
      !Number.isSafeInteger(r.revisions.view) ||
      r.revisions.view < 1 ||
      !Number.isSafeInteger(r.revisions.confirm) ||
      r.revisions.confirm < (command.capability === "confirm-quote" ? 1 : 0) ||
      (command.target.kind === "inquiry" && r.revisions.confirm !== 0) ||
      r.revisions[slot] !== command.expected[slot] + 1 ||
      ![command.expected[other], ...(cascade ? [command.expected[other] + 1] : [])].includes(
        r.revisions[other],
      ) ||
      (command.action === "grant" && r.changedCount !== 1) ||
      (otherChanged && !cascade) ||
      // A cascade revokes at least one source per capability; revisions count history, not sources.
      (otherChanged && r.changedCount < 2) ||
      (command.action === "revoke-source" && !otherChanged && r.changedCount !== 1)
    )
      throw new CrmError("回执不可用", 503);
    return { ...r, replayed: true };
  }
  const result = await mutateGrantWithinTransaction(p, staff, command, req);
  await writeAccessReceipt(p, principal, command.operationKey, canonical, result, req);
  return { ...result, replayed: false };
}

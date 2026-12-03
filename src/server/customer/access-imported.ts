import { sql } from "@payloadcms/db-postgres";
import { executeSQL } from "../db-types";
import { createHash, createHmac } from "node:crypto";
import type { Payload } from "payload";
import { relationID, type Staff } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import {
  canonicalAccessBody,
  type GrantReceipt,
  type AccessTarget,
  type StaffAccessActor,
} from "../../lib/customer-access";
import type { ImportedRevokeCommand, TxReq } from "./access-types";
import { requireLegacyCoverage, revokeSelected } from "./access-crm";
import { accessRows } from "./business-projection";
import { accessTransaction } from "./access-transaction";
import { currentAccessStaff, requireAccessTarget } from "./access-auth";
import { parseAccessCommand } from "./access-input";
import { customerAccessReleased } from "./access-release";
import { readAccessReceipt, writeAccessReceipt } from "./access-receipt";
async function scope(
  p: Payload,
  staff: NonNullable<Staff>,
  customerID: number | undefined,
  legacyLinkID: number,
  req: TxReq,
) {
  const tx = await req.transactionID;
  if (!tx) throw new CrmError("撤销需要事务", 503);
  const held = await executeSQL(
    p,
    tx,
    sql`SELECT count(DISTINCT objid)::int AS n FROM pg_locks
    WHERE locktype='advisory' AND pid=pg_backend_pid() AND granted AND mode='ExclusiveLock'
    AND classid=0 AND objsubid=1 AND objid IN (726281,726283,726272)
    AND current_setting('transaction_isolation')='read committed'`,
  );
  if (Number(held.rows[0].n) !== 3) throw new CrmError("撤销需要完整锁协议", 503);
  const link = await p.findByID({
    collection: "customer-inquiry-links",
    id: legacyLinkID,
    depth: 0,
    req,
    disableErrors: true,
  });
  if (!link || (customerID !== undefined && Number(relationID(link.customer)) !== customerID))
    throw new CrmError("授权不可用", 404);
  await requireAccessTarget(
    p,
    staff,
    { kind: "inquiry", id: Number(relationID(link.inquiry)) },
    req,
  );
  const { entry } = await requireLegacyCoverage(p, legacyLinkID, req);
  const targets: AccessTarget[] = [
    { kind: "inquiry", id: entry.inquiryID },
    ...entry.caseIDs.map((id) => ({ kind: "service-case" as const, id })),
  ];
  for (const target of targets)
    if ((await requireAccessTarget(p, staff, target, req)).inquiryID !== entry.inquiryID)
      throw new CrmError("旧授权目标已变化", 409);
  return { entry, targets, customerID: Number(relationID(link.customer)) };
}
async function snapshot(p: Payload, covered: Awaited<ReturnType<typeof scope>>, req: TxReq) {
  const {
    customerID,
    entry: { legacyLinkID },
  } = covered;
  const slots = await accessRows(
    p,
    "customer-business-grants",
    {
      customer: { equals: customerID },
      or: covered.targets.map((t) => ({
        targetKind: { equals: t.kind },
        [t.kind === "inquiry" ? "inquiry" : "serviceCase"]: { equals: t.id },
      })),
    },
    req,
  );
  const sources = await accessRows(
    p,
    "customer-grant-sources",
    { grant: { in: slots.map((g) => g.id) } },
    req,
  );
  const selected = sources.filter(
    (s) => !s.revokedAt && s.kind === "legacy-import" && relationID(s.legacyLink) === legacyLinkID,
  );
  const removed = new Set(selected.map((s) => s.id));
  const targets = covered.targets
    .map((target) => {
      const here = slots.filter(
        (g) =>
          g.targetKind === target.kind &&
          Number(relationID(target.kind === "inquiry" ? g.inquiry : g.serviceCase)) === target.id,
      );
      const active = sources.filter(
        (s) => !s.revokedAt && here.some((g) => g.id === relationID(s.grant)),
      );
      const view = here.find((g) => g.capability === "view"),
        confirm = here.find((g) => g.capability === "confirm-quote");
      const views = active.filter((s) => relationID(s.grant) === view?.id);
      const confirmations = active.filter((s) => relationID(s.grant) === confirm?.id);
      const viewRemains = views.some((s) => !removed.has(s.id));
      const confirmCascades =
        views.some((s) => removed.has(s.id)) && !viewRemains && confirmations.length > 0;
      if (confirmCascades) for (const s of confirmations) removed.add(s.id);
      return {
        ...target,
        changedCount: active.filter((s) => removed.has(s.id)).length,
        viewRemains,
        confirmRemains: confirmations.some((s) => !removed.has(s.id)),
        confirmCascades,
        revisions: {
          view: (view?.revision ?? 0) + (views.some((s) => removed.has(s.id)) ? 1 : 0),
          confirm: (confirm?.revision ?? 0) + (confirmCascades ? 1 : 0),
        },
      };
    })
    .filter((target) => target.changedCount > 0);
  return {
    selected,
    targets,
    changedCount: removed.size,
    expectedDigest: createHash("sha256")
      .update(canonicalAccessBody({ entry: covered.entry, slots, sources }))
      .digest("hex"),
  };
}
export async function previewImportedRevoke(
  p: Payload,
  actor: StaffAccessActor,
  customerID: number,
  legacyLinkID: number,
) {
  return accessTransaction(p, "read", async (req) => {
    if (
      ![customerID, legacyLinkID].every(
        (id) => Number.isSafeInteger(id) && id > 0 && id <= 2147483647,
      )
    )
      throw new CrmError("编号无效", 400);
    const covered = await scope(
      p,
      await currentAccessStaff(p, actor, req),
      customerID,
      legacyLinkID,
      req,
    );
    const impact = await snapshot(p, covered, req);
    return {
      customerID,
      legacyLinkID,
      targets: impact.targets,
      changedCount: impact.changedCount,
      expectedDigest: impact.expectedDigest,
    };
  });
}
export async function revokeImportedLinkSources(
  p: Payload,
  staff: NonNullable<Staff>,
  legacyLinkID: number,
  expectedDigest: string,
  reason: string,
  req: TxReq,
): Promise<GrantReceipt[]> {
  const checked = await scope(p, staff, undefined, legacyLinkID, req);
  const impact = await snapshot(p, checked, req);
  if (impact.expectedDigest !== expectedDigest) throw new CrmError("撤销预览已变化", 409);
  if (!impact.selected.length) throw new CrmError("无需变更", 409);
  return revokeSelected(p, staff, impact.selected, reason, req, checked.entry.inquiryID);
}
export async function executeImportedRevokeWithinTransaction(
  p: Payload,
  actor: StaffAccessActor,
  raw: unknown,
  req: TxReq,
): Promise<GrantReceipt[]> {
  const c = parseAccessCommand(raw);
  if (c.action !== "revoke-imported-link") throw new CrmError("撤销请求格式无效", 400);
  const staff = await currentAccessStaff(p, actor, req);
  if (Number(staff.id) !== c.expectedActorID) throw new CrmError("发起身份已变化", 403);
  await scope(p, staff, c.customerID, c.legacyLinkID, req);
  const principal = { kind: "staff" as const, id: Number(staff.id) },
    canonical = canonicalAccessBody(c);
  const seal = (receipts: unknown) =>
    createHmac("sha256", p.secret)
      .update(canonicalAccessBody({ command: c, receipts }))
      .digest("hex");
  const authentic = (receipts: unknown, signature: unknown) => {
    try {
      return typeof signature === "string" && signature === seal(receipts);
    } catch {
      return false;
    }
  };
  const prior = (await readAccessReceipt(p, principal, c.operationKey, canonical, req)) as {
    receipts: GrantReceipt[];
    seal: string;
  } | null;
  if (prior !== null) {
    if (
      Object.keys(prior).sort().join() !== "receipts,seal" ||
      !Array.isArray(prior.receipts) ||
      !prior.receipts.length ||
      !authentic(prior.receipts, prior.seal)
    )
      throw new CrmError("回执不可用", 503);
    return prior.receipts.map((r) => ({ ...r, replayed: true }));
  }
  const receipts = await revokeImportedLinkSources(
    p,
    staff,
    c.legacyLinkID,
    c.expectedDigest,
    c.reason,
    req,
  );
  await writeAccessReceipt(
    p,
    principal,
    c.operationKey,
    canonical,
    { receipts, seal: seal(receipts) },
    req,
  );
  return receipts;
}
export async function revokeImportedAccess(
  p: Payload,
  actor: StaffAccessActor,
  raw: ImportedRevokeCommand,
) {
  if (!(await customerAccessReleased(p))) throw new CrmError("授权功能尚未开放", 503);
  return accessTransaction(p, "write", async (req) => {
    if (!(await customerAccessReleased(p, req))) throw new CrmError("授权功能尚未开放", 503);
    return executeImportedRevokeWithinTransaction(p, actor, raw, req);
  });
}

export async function previewImportedSource(
  p: Payload,
  actor: StaffAccessActor,
  customerID: number,
  target: AccessTarget,
  sourceID: number,
) {
  return accessTransaction(p, "read", async (req) => {
    if (
      ![customerID, target.id, sourceID].every(
        (id) => Number.isSafeInteger(id) && id > 0 && id <= 2147483647,
      ) ||
      !["inquiry", "service-case"].includes(target.kind)
    )
      throw new CrmError("编号无效", 400);
    const staff = await currentAccessStaff(p, actor, req);
    await requireAccessTarget(p, staff, target, req);
    const source = await p.findByID({
      collection: "customer-grant-sources",
      id: sourceID,
      depth: 0,
      req,
      disableErrors: true,
    });
    const grant =
      source &&
      (await p.findByID({
        collection: "customer-business-grants",
        id: Number(relationID(source.grant)),
        depth: 0,
        req,
        disableErrors: true,
      }));
    if (
      !source ||
      source.kind !== "legacy-import" ||
      !grant ||
      relationID(grant.customer) !== customerID ||
      grant.targetKind !== target.kind ||
      relationID(target.kind === "inquiry" ? grant.inquiry : grant.serviceCase) !== target.id
    )
      throw new CrmError("授权不可用", 404);
    const legacyLinkID = Number(relationID(source.legacyLink));
    const covered = await scope(p, staff, customerID, legacyLinkID, req);
    if (!covered.entry.sourceIDs.includes(source.id)) throw new CrmError("授权不可用", 404);
    const impact = await snapshot(p, covered, req);
    return {
      customerID,
      legacyLinkID,
      targets: impact.targets,
      changedCount: impact.changedCount,
      expectedDigest: impact.expectedDigest,
    };
  });
}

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
  customerID: number,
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
    AND classid=0 AND objsubid=1 AND objid IN (726281,726283,726272)`,
  );
  if (Number(held.rows[0].n) !== 3) throw new CrmError("撤销需要完整锁协议", 503);
  const { link, entry } = await requireLegacyCoverage(p, legacyLinkID, req);
  if (Number(relationID(link.customer)) !== customerID) throw new CrmError("授权不可用", 404);
  const targets: AccessTarget[] = [
    { kind: "inquiry", id: entry.inquiryID },
    ...entry.caseIDs.map((id) => ({ kind: "service-case" as const, id })),
  ];
  for (const target of targets)
    if ((await requireAccessTarget(p, staff, target, req)).inquiryID !== entry.inquiryID)
      throw new CrmError("旧授权目标已变化", 409);
  return { entry, targets };
}
async function snapshot(
  p: Payload,
  customerID: number,
  legacyLinkID: number,
  covered: Awaited<ReturnType<typeof scope>>,
  req: TxReq,
) {
  const slots = await accessRows(
    p,
    "customer-business-grants",
    {
      and: [
        { customer: { equals: customerID } },
        {
          or: covered.targets.map((t) => ({
            and: [
              { targetKind: { equals: t.kind } },
              { [t.kind === "inquiry" ? "inquiry" : "serviceCase"]: { equals: t.id } },
            ],
          })),
        },
      ],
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
  for (const view of slots.filter((g) => g.capability === "view")) {
    const active = sources.filter((s) => relationID(s.grant) === view.id && !s.revokedAt);
    if (active.length && active.every((s) => removed.has(s.id))) {
      const confirm = slots.find(
        (g) =>
          g.capability === "confirm-quote" &&
          relationID(g.serviceCase) === relationID(view.serviceCase),
      );
      for (const s of sources.filter(
        (s) => confirm && relationID(s.grant) === confirm.id && !s.revokedAt,
      ))
        removed.add(s.id);
    }
  }
  return {
    selected,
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
    const impact = await snapshot(p, customerID, legacyLinkID, covered, req);
    return {
      customerID,
      legacyLinkID,
      targets: covered.targets,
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
  const covered = await requireLegacyCoverage(p, legacyLinkID, req);
  const customerID = Number(relationID(covered.link.customer));
  const checked = await scope(p, staff, customerID, legacyLinkID, req);
  const impact = await snapshot(p, customerID, legacyLinkID, checked, req);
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
  if (!customerAccessReleased()) throw new CrmError("授权功能尚未开放", 503);
  return accessTransaction(p, "write", (req) =>
    executeImportedRevokeWithinTransaction(p, actor, raw, req),
  );
}

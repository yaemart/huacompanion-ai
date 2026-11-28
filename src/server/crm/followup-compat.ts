import { Locked, type Payload, type PayloadRequest } from "payload";
import { sql } from "@payloadcms/db-postgres";
import type { CrmFollowup, CrmFollowupSlot } from "../../../payload-types";
import { relationID, isAdmin, isManager } from "../../cms/access";
import { primaryProjectionToken } from "../../cms/crm/primary-projection";
import { CrmError } from "../../lib/crm";
import type { FollowupCommand, FollowupDraft, FollowupReceipt } from "../../lib/crm-followups";
import { followUps } from "../../lib/intake-followups";
import { appendIntakeFollowupInTransaction } from "../intake-followups";
import { type CrmActor } from "./access";
import {
  followupAnchor,
  effectiveAssignee,
  followupConflict,
  type Anchor,
} from "./followup-access";
import { followupReadTransaction } from "./followup-read";
import {
  sourceRows,
  cutoverMailGate,
  suppressUnattemptedMail,
  primarySourceIssue,
} from "./followup-sources";
export async function primarySlot(
  p: Payload,
  inquiryID: number,
  req: Partial<PayloadRequest>,
): Promise<CrmFollowupSlot | undefined> {
  return (
    await p.find({
      collection: "crm-followup-slots",
      where: { inquiry: { equals: inquiryID } },
      limit: 1,
      depth: 0,
      req,
    })
  ).docs[0];
}
async function legacyRecord(p: Payload, inquiryID: number, req: Partial<PayloadRequest>) {
  const raw = (
    await sourceRows(
      p,
      sql`SELECT next_follow_up,follow_ups,updated_at FROM inquiries WHERE id=${inquiryID}`,
      req,
    )
  )[0];
  if (!raw) throw new CrmError("咨询不可用", 404);
  const date =
    raw.next_follow_up === null
      ? null
      : new Date(
          raw.next_follow_up instanceof Date
            ? raw.next_follow_up.getTime()
            : String(raw.next_follow_up),
        );
  return {
    due: date === null ? null : Number.isFinite(date.getTime()) ? date.toISOString() : "invalid",
    followUps: raw.follow_ups,
    updatedAt: new Date(String(raw.updated_at)).toISOString(),
  };
}
export async function readPrimaryFollowup(p: Payload, user: CrmActor, inquiryID: number) {
  return followupReadTransaction(p, user, async (actor, req) => {
    const anchor = await followupAnchor(p, actor, { kind: "inquiry", id: inquiryID }, req),
      legacy = await legacyRecord(p, inquiryID, req),
      slot = await primarySlot(p, inquiryID, req);
    const id = relationID(slot?.currentTask);
    const task = id ? await p.findByID({ collection: "crm-followups", id, depth: 0, req }) : null;
    if (
      task &&
      (task.type !== "primary" ||
        task.anchorKind !== "inquiry" ||
        relationID(task.inquiry) !== inquiryID ||
        task.state !== "pending" ||
        task.dueAt !== legacy.due)
    )
      throw new CrmError("主来源资料不一致，请管理员核对", 503);
    const owner = await effectiveAssignee(p, anchor, req);
    let history: ReturnType<typeof followUps>;
    try {
      history = followUps(legacy.followUps);
    } catch {
      throw new CrmError("旧跟进记录不可用", 503);
    }
    return {
      state:
        legacy.due === "invalid"
          ? ("blocked" as const)
          : (slot?.cutoverState ?? ("unmapped" as const)),
      context: anchor.version,
      slotRevision: slot?.revision ?? 0,
      generation: slot?.generation ?? 0,
      nextFollowUp: legacy.due === "invalid" ? null : legacy.due,
      closed: anchor.suspended,
      ownerID: owner,
      userID: Number(actor.id),
      canImport: isAdmin(actor),
      canArrangeUnassigned: isManager(actor),
      legacyFollowUps: history,
      currentTask: task
        ? {
            id: task.id,
            type: "primary" as const,
            title: task.title,
            dueAt: task.dueAt,
            revision: task.revision,
            needsReview: task.needsReview,
            assigneeID: Number(relationID(task.assignee)) || null,
            needsAssignment: owner === null || relationID(task.assignee) !== owner,
          }
        : null,
    };
  });
}
export async function preparePrimaryChange(
  p: Payload,
  task: CrmFollowup,
  expected: number | undefined,
  req: Partial<PayloadRequest>,
) {
  if (task.type !== "primary") {
    if (expected !== undefined) throw new CrmError("附加事项不接受主来源版本");
    return undefined;
  }
  const slot = await primarySlot(p, Number(relationID(task.inquiry)), req);
  if (!slot || slot.cutoverState !== "managed" || slot.revision !== expected)
    throw followupConflict();
  if (task.state === "pending") {
    if (relationID(slot.currentTask) !== task.id) throw followupConflict();
    const legacy = await legacyRecord(p, Number(relationID(task.inquiry)), req);
    if (legacy.due !== task.dueAt) throw new CrmError("主日期来源不一致，请核对", 503);
  }
  return slot;
}
export async function applyPrimaryProjection(
  p: Payload,
  actor: CrmActor,
  inquiryID: number,
  due: string | null,
  req: Partial<PayloadRequest>,
  realResult?: { body: string; key: string },
) {
  const at = new Date().toISOString(),
    previous = req.context;
  req.context = { ...previous, crmPrimaryProjection: primaryProjectionToken, primaryAuditAt: at };
  try {
    if (realResult)
      await appendIntakeFollowupInTransaction({ ...req, payload: p }, actor, {
        kind: "inquiries",
        id: inquiryID,
        ...realResult,
      });
    const saved = await p.update({
      collection: "inquiries",
      id: inquiryID,
      user: actor,
      req,
      overrideAccess: false,
      overrideLock: false,
      context: req.context,
      data: { nextFollowUp: due },
    });
    return { inquiryUpdatedAt: saved.updatedAt, nextFollowUp: saved.nextFollowUp ?? null };
  } catch (e) {
    if (e instanceof Locked) throw new CrmError("咨询正由其他员工编辑，请稍后核对", 423);
    throw e;
  } finally {
    req.context = previous;
  }
}
type CreatePrimary = (anchor: Anchor, draft: FollowupDraft) => Promise<CrmFollowup>;
export async function schedulePrimary(
  p: Payload,
  actor: CrmActor,
  anchor: Anchor,
  input: Extract<FollowupCommand, { action: "schedulePrimaryFollowup" }>,
  req: Partial<PayloadRequest>,
  create: CreatePrimary,
) {
  if (anchor.kind !== "inquiry") throw new CrmError("主事项必须绑定咨询");
  const old = await primarySlot(p, anchor.id, req),
    legacy = await legacyRecord(p, anchor.id, req);
  if (
    (old?.revision ?? 0) !== input.expectedSlotRevision ||
    old?.currentTask ||
    old?.cutoverState === "blocked" ||
    (!old && legacy.due !== null)
  )
    throw followupConflict();
  if (await primarySourceIssue(p, anchor.id, req))
    throw new CrmError("咨询来源缺少团队或存在跨团队关联，请管理员核对", 409);
  const gate = await cutoverMailGate(p, req, anchor.id);
  if (gate.blocked) throw new CrmError("旧发送仍待核实，不能接管", 409);
  await suppressUnattemptedMail(p, req, gate.suppress, Number(actor.id));
  const task = await create(anchor, input);
  const data = {
    inquiry: anchor.id,
    sourceKey: `legacy-inquiry:${anchor.id}`,
    generation: (old?.generation ?? 0) + 1,
    revision: (old?.revision ?? 0) + 1,
    currentTask: task.id,
    cutoverState: "managed" as const,
    provenance: {
      source: "staff-arrangement",
      suppressedMailIDs: gate.suppress,
      actor: Number(actor.id),
      at: new Date().toISOString(),
    },
  };
  const slot = old
    ? await p.update({ collection: "crm-followup-slots", id: old.id, data, req })
    : await p.create({ collection: "crm-followup-slots", data, req });
  return {
    task,
    slotRevision: slot.revision,
    ...(await applyPrimaryProjection(p, actor, anchor.id, task.dueAt, req)),
  };
}
export async function finishPrimaryChange(
  p: Payload,
  actor: CrmActor,
  input: FollowupCommand,
  before: CrmFollowup,
  after: CrmFollowup,
  slot: CrmFollowupSlot | undefined,
  successor: CrmFollowup | undefined,
  req: Partial<PayloadRequest>,
): Promise<Partial<FollowupReceipt>> {
  if (!slot) return {};
  const terminal = before.state === "pending" && after.state !== "pending";
  const current = terminal ? (successor?.id ?? null) : (relationID(slot.currentTask) ?? null);
  const saved = await p.update({
    collection: "crm-followup-slots",
    id: slot.id,
    req,
    data: {
      currentTask: current,
      generation: slot.generation + (successor ? 1 : 0),
      revision: slot.revision + 1,
    },
  });
  const result: Partial<FollowupReceipt> = { slotRevision: saved.revision };
  if (terminal || before.dueAt !== after.dueAt) {
    const real =
      input.action === "completeFollowup"
        ? { body: input.body, key: input.operationKey }
        : undefined;
    Object.assign(
      result,
      await applyPrimaryProjection(
        p,
        actor,
        Number(relationID(before.inquiry)),
        terminal ? (successor?.dueAt ?? null) : after.dueAt,
        req,
        real,
      ),
    );
  }
  return result;
}

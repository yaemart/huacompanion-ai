import { clientFollowupSummaries, inquiryFollowupSummary } from "./followup-summary";
import { primarySlot } from "./followup-compat";
import { followupEventDetails } from "../../lib/crm-followup-events";
import type { Payload, PayloadRequest } from "payload";
import { relationID, isManager } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import type { FollowupPage, FollowupReadContext, FollowupItem } from "../../lib/crm-followups";
import { transactionSession } from "../db-types";
import { currentActor, type CrmActor } from "./access";
import { followupAnchor, followupScope, followupTask, effectiveAssignee } from "./followup-access";
export async function followupReadTransaction<T>(
  p: Payload,
  user: CrmActor,
  fn: (actor: CrmActor, req: Partial<PayloadRequest>) => Promise<T>,
): Promise<T> {
  const id = await p.db.beginTransaction();
  if (!id) throw Error("Transaction required");
  try {
    const db = transactionSession(p, id).db;
    await db.execute("SET TRANSACTION ISOLATION LEVEL READ COMMITTED, READ ONLY");
    await db.execute("SELECT pg_advisory_xact_lock(726281)");
    await db.execute("SELECT pg_advisory_xact_lock(726283)");
    const req = { transactionID: id };
    const result = await fn(await currentActor(p, user, req), req);
    await p.db.commitTransaction(id);
    return result;
  } catch (e) {
    await p.db.rollbackTransaction(id);
    throw e;
  }
}
function paging(page: number, limit: number) {
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 100000 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 50
  )
    throw new CrmError("分页超出范围");
}
export async function followupList(
  p: Payload,
  user: CrmActor,
  context: FollowupReadContext,
  page = 1,
  limit = 20,
): Promise<FollowupPage> {
  paging(page, limit);
  return followupReadTransaction(p, user, (actor, req) =>
    followupListWithinTransaction(p, actor, context, req, new Date().toISOString(), page, limit),
  );
}
export async function followupListWithinTransaction(
  p: Payload,
  actor: CrmActor,
  context: FollowupReadContext,
  req: Partial<PayloadRequest>,
  asOf: string,
  page = 1,
  limit = 20,
): Promise<FollowupPage> {
  paging(page, limit);
  const anchor = await followupAnchor(p, actor, context, req);
  const scope = await followupScope(p, actor, context, req);
  const summary =
    context.kind === "client"
      ? (await clientFollowupSummaries(p, actor, req, asOf, undefined, context.id)).get(context.id)!
      : await inquiryFollowupSummary(p, actor, req, asOf, context.id);
  const rootSlot = context.kind === "inquiry" ? await primarySlot(p, context.id, req) : undefined;
  const now = Date.parse(asOf);
  const start = Math.floor((now + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000;
  const result = await p.find({
    collection: "crm-followups",
    where: scope,
    sort: ["dueAt", "id"],
    page,
    limit,
    depth: 0,
    req,
  });
  const items: FollowupItem[] = [];
  for (const task of result.docs) {
    const { anchor: own, linkRevision } = await followupTask(p, actor, context, task.id, req);
    const effective = await effectiveAssignee(p, own, req);
    const needsAssignment = effective === null || effective !== relationID(task.assignee);
    const suspended = anchor.suspended || own.suspended;
    const executable =
      task.state === "pending" && !suspended && !needsAssignment && !task.needsReview;
    const due = Date.parse(task.dueAt);
    const slot = task.type === "primary" ? await primarySlot(p, own.id, req) : undefined;
    if (task.type === "primary" && !slot) throw new CrmError("主来源槽缺失", 503);
    items.push({
      id: task.id,
      reference: task.reference,
      type: task.type,
      ...(slot ? { slotRevision: slot.revision } : {}),
      anchorKind: task.anchorKind,
      anchorID: own.id,
      parentVersion: own.version,
      ...(linkRevision === undefined ? {} : { linkRevision }),
      title: task.title,
      description: task.description ?? "",
      assigneeID: Number(relationID(task.assignee)) || null,
      dueAt: task.dueAt,
      state: task.state,
      revision: task.revision,
      needsReview: task.needsReview,
      needsAssignment,
      suspended,
      overdue: executable && due < now,
      dueToday: executable && due >= start && due < start + 86400000,
      effectiveAssigneeID: effective,
      canExecute:
        task.state === "pending" &&
        !suspended &&
        !needsAssignment &&
        effective === Number(actor.id),
      canManage: isManager(actor) && !suspended,
      canAssign: isManager(actor) && !suspended && task.state === "pending" && effective !== null,
      canCorrect:
        task.state !== "pending" &&
        !suspended &&
        (isManager(actor) || (!needsAssignment && effective === Number(actor.id))),
    });
  }
  const owner = await effectiveAssignee(p, anchor, req);
  return {
    asOf,
    summary,
    primaryState:
      context.kind === "client"
        ? "multiple"
        : rootSlot?.cutoverState === "managed"
          ? rootSlot.currentTask
            ? "pending"
            : "none"
          : "legacy",
    context: anchor.version,
    items,
    total: result.totalDocs,
    page,
    limit,
    viewerID: Number(actor.id),
    canManage: isManager(actor) && !anchor.suspended,
    canCreate: !anchor.suspended && (isManager(actor) || owner === Number(actor.id)),
    createAssigneeID: owner,
  };
}
export async function followupEvents(
  p: Payload,
  user: CrmActor,
  context: FollowupReadContext,
  taskID: number,
  page = 1,
  limit = 20,
) {
  paging(page, limit);
  return followupReadTransaction(p, user, async (actor, req) => {
    await followupTask(p, actor, context, taskID, req);
    const result = await p.find({
      collection: "crm-followup-events",
      where: { task: { equals: taskID } },
      sort: "-seq",
      page,
      limit,
      depth: 0,
      req,
    });
    return {
      items: result.docs.map((e) => ({
        id: e.id,
        seq: e.seq,
        action: e.action,
        actorID: relationID(e.actor),
        at: e.serverTime,
        details: followupEventDetails(e.details),
      })),
      total: result.totalDocs,
      page,
      limit,
    };
  });
}

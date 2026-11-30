import {
  legacySourceSet,
  legacyInquiryForKey,
  isManagedFollowupSource,
  isManagedMailSource,
} from "../crm/followup-sources";
import { admitDispatch, withLocalTransport } from "../local-mail-dispatch";
import { configuredMailEnabled } from "./mail";
import { executeSQL } from "../db-types";
import { refreshSharedNoteAssignees } from "../immigration/shared-note-tasks";
import { canAccessContentKind, canReviewContent } from "../../cms/access";
import { randomUUID } from "node:crypto";
import type { Payload, PayloadRequest, RequiredDataFromCollectionSlug, Where } from "payload";
import type {
  Staff as PayloadStaff,
  WorkflowNotification,
  WorkflowTask,
  WorkflowMailJob,
  WorkflowEvent as StoredWorkflowEvent,
  WorkflowCustomerNotification,
} from "../../../payload-types";
import type { Staff } from "../../cms/access";
import type { CustomerIdentity } from "../customer/service";
import type { MailResult, MailMessage } from "./mail";
import { transactionSession } from "../db-types";
import { staffDigestAt, type DigestCandidate } from "../../lib/staff-daily-digest";
import { chinaDay } from "../../lib/staff-today";
interface WorkflowActionInput {
  action: string;
  id?: number | string;
  enabled?: unknown;
  assignee?: number | string;
  dueAt?: unknown;
  reason?: unknown;
}
type UniqueCollection =
  | "workflow-events"
  | "workflow-tasks"
  | "workflow-notifications"
  | "workflow-customer-notifications"
  | "workflow-mail-jobs";

import { isActiveStaff, isManager, isAdmin, relationID } from "../../cms/access";
import { postponeDate, reminderKey } from "../../lib/workflow";
import { sendConfiguredMail } from "./mail";
import { customerOwnsInquiry } from "../customer/service";
import { accessTransaction } from "../customer/access-transaction";
import { currentAccessCustomer } from "../customer/access-auth";
import { accessTrack } from "../customer/access-read";
import {
  customerEventRecipients,
  notificationEventTarget,
  noticeTargets,
  markAccessNoticeRead,
} from "../customer/access-notifications";
import { customerNotificationText } from "../../lib/workflow";
export type WorkflowEvent = DigestCandidate & {
  key: string;
  inquiry?: string | number;
  serviceCase?: number;
  contentDraft?: string | number;
  recipient?: string | number;
  title: string;
};
async function unique<TSlug extends UniqueCollection>(
  p: Payload,
  collection: TSlug,
  key: string,
  data: Omit<RequiredDataFromCollectionSlug<TSlug>, "key">,
  req?: Partial<PayloadRequest>,
) {
  const old = (await p.find({ collection, where: { key: { equals: key } }, limit: 1, req }))
    .docs[0];
  if (old) return old;
  try {
    return await p.create({
      collection,
      data: { key, ...data } as RequiredDataFromCollectionSlug<TSlug>,
      req,
    });
  } catch (error) {
    const raced = (await p.find({ collection, where: { key: { equals: key } }, limit: 1, req }))
      .docs[0];
    if (raced) return raced;
    throw error;
  }
}
export async function visible(
  p: Payload,
  user: Staff,
  doc: Pick<WorkflowTask, "inquiry" | "contentDraft" | "policyGroup"> &
    Partial<Pick<WorkflowNotification, "performanceIncident" | "recipient">>,
  req?: Partial<PayloadRequest>,
) {
  if (!isActiveStaff(user)) return false;
  if (doc.performanceIncident) return String(relationID(doc.recipient)) === String(user!.id);
  const inquiry = relationID(doc.inquiry),
    draft = relationID(doc.contentDraft);
  try {
    if (relationID(doc.policyGroup) !== undefined) {
      if (!canAccessContentKind(user, "immigration-policy")) return false;
      await p.findByID({
        collection: "policy-groups",
        id: relationID(doc.policyGroup)!,
        depth: 0,
        req,
      });
      return true;
    }
    if (inquiry !== undefined) {
      await p.findByID({
        collection: "inquiries",
        id: inquiry,
        user,
        overrideAccess: false,
        depth: 0,
        req,
      });
      return true;
    }
    if (draft !== undefined) {
      await p.findByID({
        collection: "content-drafts",
        id: draft,
        user,
        overrideAccess: false,
        depth: 0,
        req,
      });
      return true;
    }
    return isAdmin(user);
  } catch {
    return false;
  }
}
export async function enqueueWorkflowEvent(
  p: Payload,
  event: WorkflowEvent,
  req?: Partial<PayloadRequest>,
  now = Date.now(),
) {
  const source = await legacyInquiryForKey(p, event.key, req);
  if (!source) return enqueueWorkflowEventWithin(p, event, req, now);
  if (req) {
    if (await isManagedFollowupSource(p, event.key, req)) return null;
    return enqueueWorkflowEventWithin(p, event, req, now);
  }
  const id = await p.db.beginTransaction();
  if (!id) throw Error("Transaction required");
  try {
    const db = transactionSession(p, id).db;
    await db.execute("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
    await db.execute("SELECT pg_advisory_xact_lock(726281)");
    const owned = { transactionID: id };
    const result = (await isManagedFollowupSource(p, event.key, owned))
      ? null
      : await enqueueWorkflowEventWithin(p, event, owned, now);
    await p.db.commitTransaction(id);
    return result;
  } catch (error) {
    await p.db.rollbackTransaction(id);
    throw error;
  }
}
async function enqueueWorkflowEventWithin(
  payload: Payload,
  event: WorkflowEvent,
  req?: Partial<PayloadRequest>,
  now = Date.now(),
): Promise<StoredWorkflowEvent | undefined> {
  const p = payload;
  const customerEvent = ["quote-sent", "quote-confirmed", "case-stage"].includes(event.type);
  if (customerEvent && !req?.transactionID)
    return accessTransaction(p, "write", (r) => enqueueWorkflowEventWithin(p, event, r, now));
  if (customerEvent) {
    const db = transactionSession(p, (await req!.transactionID)!).db;
    await db.execute("SELECT pg_advisory_xact_lock(726281)");
    await db.execute("SELECT pg_advisory_xact_lock(726283)");
    await notificationEventTarget(p, event, req!);
  }
  const prior = customerEvent
    ? (
        await p.find({
          collection: "workflow-events",
          where: { key: { equals: event.key } },
          depth: 0,
          limit: 1,
          req,
        })
      ).docs[0]
    : undefined;
  if (
    prior &&
    (prior.type !== event.type ||
      Number(relationID(prior.inquiry)) !== Number(event.inquiry) ||
      (prior.serviceCase && Number(relationID(prior.serviceCase)) !== event.serviceCase))
  )
    throw Error("Notification replay target mismatch");
  const settings = await p.findGlobal({ slug: "workflow-settings", req });
  const enabled = !settings.enabledEvents || settings.enabledEvents.includes(event.type);
  const eventData = {
    key: event.key,
    type: event.type,
    title: event.title,
    dueAt: event.dueAt,
    serviceCase: event.serviceCase,
    inquiry: event.inquiry as number | undefined,
    contentDraft: event.contentDraft as number | undefined,
    recipient: event.recipient as number | undefined,
  };
  const e = await unique(p, "workflow-events", event.key, eventData, req);
  let recipient = event.recipient;
  if (!recipient && event.inquiry) {
    const inquiry = await p.findByID({ collection: "inquiries", id: event.inquiry, depth: 0, req });
    recipient = relationID(inquiry.owner);
  }
  if (event.inquiry && ["quote-sent", "quote-confirmed"].includes(event.type)) {
    let page = 1;
    for (;;) {
      const oldEvents = await p.find({
        collection: "workflow-events",
        where: {
          and: [
            { inquiry: { equals: event.inquiry } },
            { type: { equals: "quote-sent" } },
            { id: { less_than: e.id } },
          ],
        },
        limit: 100,
        page,
        depth: 0,
        req,
      });
      for (const old of oldEvents.docs) {
        const tasks = await p.find({
          collection: "workflow-tasks",
          where: { and: [{ key: { equals: old.key } }, { status: { equals: "open" } }] },
          limit: 100,
          depth: 0,
          req,
        });
        for (const task of tasks.docs)
          await p.update({
            collection: "workflow-tasks",
            id: task.id,
            data: {
              status: "done",
              history: [
                ...(Array.isArray(task.history) ? task.history : []),
                {
                  at: new Date().toISOString(),
                  action: "system-close",
                  reason: event.type === "quote-confirmed" ? "系统已确认" : "新版替代",
                  event: event.key,
                },
              ],
            },
            req,
          });
      }
      if (!oldEvents.hasNextPage) break;
      page++;
    }
  }
  if (!enabled) return e;
  if (
    ["inquiry-created", "owner-changed", "customer-reply", "quality-due"].includes(event.type) ||
    (event.dueAt && !["task-due", "task-escalated"].includes(event.type))
  )
    await unique(
      p,
      "workflow-tasks",
      event.key,
      {
        inquiry: event.inquiry as number | undefined,
        contentDraft: event.contentDraft as number | undefined,
        assignee: recipient as number | undefined,
        title: event.title,
        dueAt: event.dueAt,
        status: "open",
        history: [],
      },
      req,
    );
  if (event.inquiry && customerEvent && !prior) {
    for (const customerID of await customerEventRecipients(p, event, req!)) {
      const notification = await unique(
        p,
        "workflow-customer-notifications",
        `${event.key}:customer:${customerID}`,
        {
          customer: customerID,
          inquiry: Number(event.inquiry),
          serviceCase: event.serviceCase,
          type: event.type,
          title: "Business update",
        },
        req,
      );
      if (settings.emailEnabled)
        await unique(
          p,
          "workflow-mail-jobs",
          `customer-notification:${notification.id}`,
          {
            customerNotification: notification.id,
            status: "queued",
            attempts: 0,
            nextAt: new Date().toISOString(),
          },
          req,
        );
    }
  }
  if (!recipient) return e;
  let digestAt = staffDigestAt(true, event, now);
  if (digestAt) {
    const staff = await p.findByID({
      collection: "staff",
      id: recipient,
      depth: 0,
      disableErrors: true,
      req: req && { ...req },
    });
    if (staff?.dailyDigestEnabled !== true) digestAt = undefined;
  }
  const n = await unique(
    p,
    "workflow-notifications",
    `${event.key}:${recipient}`,
    {
      event: e.id,
      inquiry: event.inquiry as number | undefined,
      contentDraft: event.contentDraft as number | undefined,
      recipient: recipient as number,
      title: event.title,
      digestAt,
    },
    req,
  );
  if (settings.emailEnabled && !n.digestAt)
    await unique(
      p,
      "workflow-mail-jobs",
      `notification:${n.id}`,
      { notification: n.id, status: "queued", attempts: 0, nextAt: new Date().toISOString() },
      req,
    );
  return e;
}
export async function customerWorkflowRead(
  payload: Payload,
  customer: CustomerIdentity,
  req?: Partial<PayloadRequest>,
): Promise<
  (Pick<WorkflowCustomerNotification, "id" | "type" | "title" | "readAt" | "createdAt"> & {
    inquiry?: string | number;
    target?: import("../../lib/customer-access").AccessTarget;
  })[]
> {
  const p = payload;
  if (!req) return accessTransaction(p, "read", (r) => customerWorkflowRead(p, customer, r));
  await currentAccessCustomer(p, customer, req);
  const targets = await noticeTargets(p, customer.id, req);
  const native = (await accessTrack(p, customer.id, req)) === "v1";
  const notifications = [];
  let page = 1;
  for (;;) {
    const result = await p.find({
      collection: "workflow-customer-notifications",
      where: { customer: { equals: customer.id } },
      sort: ["-createdAt", "-id"],
      limit: 100,
      page,
      depth: 0,
      req,
    });
    for (const n of result.docs) {
      if (!targets.has(n.id)) continue;
      notifications.push({
        id: n.id,
        type: n.type,
        ...(native ? { target: targets.get(n.id)! } : { inquiry: relationID(n.inquiry) }),
        title: n.title,
        readAt: n.readAt,
        createdAt: n.createdAt,
      });
    }
    if (!result.hasNextPage) break;
    page++;
  }
  return notifications;
}
export async function customerWorkflowMarkRead(
  p: Payload,
  customer: CustomerIdentity,
  id: string | number,
  req?: Partial<PayloadRequest>,
) {
  return markAccessNoticeRead(p, customer, Number(id), req);
}
function workflowView(d: WorkflowNotification | WorkflowTask) {
  const task = d as Partial<WorkflowTask>;
  const notification = d as Partial<WorkflowNotification>;
  return {
    id: d.id,
    title: d.title,
    inquiry: relationID(d.inquiry),
    contentDraft: relationID(d.contentDraft),
    performanceIncident: notification.performanceIncident,
    policyGroup: relationID(task.policyGroup),
    assignee: relationID(task.assignee),
    status: task.status,
    dueAt: task.dueAt,
    readAt: notification.readAt,
    createdAt: d.createdAt,
    history: task.history,
  };
}
type WorkflowView = ReturnType<typeof workflowView>;
type WorkflowStaff = NonNullable<Staff> & Pick<PayloadStaff, "dailyDigestEnabled">;
export async function workflowRead(payload: Payload, user: WorkflowStaff, now = Date.now()) {
  if (!isActiveStaff(user)) throw Error("Unauthorized");
  const p = payload;
  await refreshSharedNoteAssignees(p);
  const notifications: WorkflowView[] = [],
    tasks: WorkflowView[] = [];
  const digests = new Map<string, WorkflowView[]>();
  const oldSources = await legacySourceSet(p);
  const inbox: Where = {
    and: [
      { recipient: { equals: user.id } },
      {
        or: [
          { digestAt: { exists: false } },
          { digestAt: { less_than_equal: new Date(now).toISOString() } },
        ],
      },
    ],
  };
  for (const [collection, target] of [
    ["workflow-notifications", notifications],
    ["workflow-tasks", tasks],
  ] as const) {
    let page = 1;
    for (;;) {
      const result = await p.find({
        collection,
        where: {
          and: [
            collection === "workflow-notifications" ? inbox : {},
            {
              id: {
                not_in:
                  collection === "workflow-notifications"
                    ? oldSources.notifications
                    : oldSources.tasks,
              },
            },
          ],
        },
        limit: 100,
        page,
        depth: 0,
        sort: "-createdAt",
      });
      for (const d of result.docs) {
        if (!(await visible(p, user, d))) continue;
        const item = workflowView(d);
        if ("digestAt" in d && d.digestAt) {
          const { date } = chinaDay(Date.parse(d.digestAt));
          const entries = digests.get(date) ?? [];
          entries.push(item);
          digests.set(date, entries);
        } else target.push(item);
      }
      if (!result.hasNextPage) break;
      page++;
    }
  }
  const mailJobs = isAdmin(user)
    ? (
        await p.find({
          collection: "workflow-mail-jobs",
          where: {
            and: [
              { status: { not_equals: "sent" } },
              { id: { not_in: oldSources.mail.map((j) => j.id) } },
            ],
          },
          limit: 100,
          sort: "-createdAt",
          depth: 0,
        })
      ).docs.map((j) => ({
        id: j.id,
        status: j.status,
        attempts: j.attempts,
        nextAt: j.nextAt,
        createdAt: j.createdAt,
        canRetry: canRetryMail(j),
      }))
    : [];
  const permissions = { canAssign: isManager(user), canReviewContent: canReviewContent(user) };
  return {
    notifications,
    digests: [...digests]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([date, items]) => ({ date, items })),
    dailyDigestEnabled: user.dailyDigestEnabled === true,
    tasks,
    mailJobs,
    userID: user.id,
    ...permissions,
  };
}
export async function workflowAction(
  payload: Payload,
  user: WorkflowStaff,
  input: WorkflowActionInput,
) {
  if (!isActiveStaff(user)) throw Error("Unauthorized");
  if (input.action === "retry-mail") {
    if (!input.id) throw Error("请先选择通知");
    const fresh = await payload.findByID({ collection: "staff", id: user.id, depth: 0 });
    if (!isAdmin(fresh)) throw Error("Forbidden");
    await updateMailJob(payload, input.id, async (current, req) => {
      if (await isManagedMailSource(payload, current, req))
        throw Error("旧提醒已由主跟进事项接管，请打开咨询主事项控制区");
      if (!canRetryMail(current)) throw Error("该邮件不能安全重试，请在供应商后台核实");
      return {
        status: "queued",
        attempts: 0,
        nextAt: new Date().toISOString(),
        lease: null,
        leaseUntil: null,
      };
    });
    return { ok: true };
  }
  const id = await payload.db.beginTransaction();
  if (!id) throw Error("Transaction required");
  try {
    await transactionSession(payload, id).db.execute("SELECT pg_advisory_xact_lock(726281)");
    // Payload mutates local requests; preserve a fresh request for each transaction operation.
    const req: Partial<PayloadRequest> = { transactionID: id };
    const fresh = await payload.findByID({
      collection: "staff",
      id: user?.id,
      depth: 0,
      req: { ...req },
    });
    const result = await actionWithinTransaction(payload, fresh, input, req);
    await payload.db.commitTransaction(id);
    return result;
  } catch (error) {
    await payload.db.rollbackTransaction(id);
    throw error;
  }
}
async function actionWithinTransaction(
  p: Payload,
  user: WorkflowStaff,
  input: WorkflowActionInput,
  req: Partial<PayloadRequest>,
) {
  if (!isActiveStaff(user)) throw Error("Unauthorized");
  if (input.action === "set-daily-digest") {
    if (typeof input.enabled !== "boolean") throw Error("请选择是否接收每日摘要");
    if ((user.dailyDigestEnabled === true) !== input.enabled)
      await p.update({
        collection: "staff",
        id: user.id,
        user,
        data: { dailyDigestEnabled: input.enabled },
        req: { ...req },
      });
    return { ok: true };
  }
  if (!input.id) throw Error("请选择通知或待办");
  const collection = input.action === "read" ? "workflow-notifications" : "workflow-tasks";
  const d = await p.findByID({ collection, id: input.id, depth: 0, req: { ...req } });
  if (!(await visible(p, user, d, { ...req }))) throw Error("Forbidden");
  if (await isManagedFollowupSource(p, d.key, req))
    throw Error("旧提醒已由主跟进事项接管，请打开咨询主事项控制区");
  if (input.action === "read") {
    const notice = d as WorkflowNotification;
    if (String(relationID(notice.recipient)) !== String(user.id)) throw Error("Forbidden");
    if (notice.digestAt && Date.parse(notice.digestAt) > Date.now()) throw Error("该摘要尚未送达");
    await p.update({
      collection,
      id: d.id,
      data: { readAt: new Date().toISOString() },
      req: { ...req },
    });
    return { ok: true };
  }
  const task = d as WorkflowTask;
  const data: Partial<WorkflowTask> = {};
  if (task.status === "done") throw Error("任务已完成");
  if (input.action === "assign") {
    if (!isManager(user)) throw Error("Forbidden");
    const staff = await p.findByID({
      collection: "staff",
      id: input.assignee!,
      depth: 0,
      req: { ...req },
    });
    if (!(await visible(p, staff, d, { ...req }))) throw Error("负责人无法访问此记录");
    data.assignee = staff.id;
  } else if (input.action === "claim") {
    if (relationID(task.assignee)) throw Error("已有负责人");
    data.assignee = user.id as number;
  } else {
    if (String(relationID(task.assignee)) !== String(user.id) && !isManager(user))
      throw Error("Forbidden");
    if (input.action === "done") {
      if (relationID(task.policyGroup)) throw Error("请在政策说明审核通过后自动完成复核待办");
      data.status = "done";
    } else if (input.action === "postpone") data.dueAt = postponeDate(input.dueAt, input.reason);
    else throw Error("无效操作");
  }
  data.history = [
    ...(Array.isArray(task.history) ? task.history : []),
    {
      at: new Date().toISOString(),
      actor: user.id,
      action: input.action,
      reason: input.action === "postpone" ? input.reason : undefined,
      assignee: data.assignee,
      dueAt: data.dueAt,
    },
  ];
  const result = await p.update({
    collection: "workflow-tasks",
    where: { and: [{ id: { equals: d.id } }, { updatedAt: { equals: d.updatedAt } }] },
    data,
    req: { ...req },
  });
  if (!result.docs.length) throw Error("任务已变更，请刷新重试");
  return { ok: true };
}
function canRetryMail(job: Pick<WorkflowMailJob, "status" | "createdAt">) {
  return (
    ["failed", "uncertain", "disabled", "retry"].includes(job.status) &&
    Date.now() - Date.parse(job.createdAt) < 23 * 3600000
  );
}
async function updateMailJob(
  payload: Payload,
  id: string | number,
  change: (
    job: WorkflowMailJob,
    req: Partial<PayloadRequest>,
  ) => Partial<WorkflowMailJob> | null | Promise<Partial<WorkflowMailJob> | null>,
) {
  const tx = await payload.db.beginTransaction();
  if (!tx) throw Error("Transaction required");
  const p = payload,
    req = { transactionID: tx };
  try {
    await transactionSession(payload, tx).db.execute("SELECT pg_advisory_xact_lock(726282)");
    const job = await p.findByID({ collection: "workflow-mail-jobs", id, depth: 0, req });
    const data = await change(job, req);
    if (data) await p.update({ collection: "workflow-mail-jobs", id, data, req });
    await payload.db.commitTransaction(tx);
    return !!data;
  } catch (error) {
    await payload.db.rollbackTransaction(tx);
    throw error;
  }
}
export async function runWorkflowJobs(payload: Payload) {
  const p = payload;
  await refreshSharedNoteAssignees(p);
  const now = new Date();
  const settings = await p.findGlobal({ slug: "workflow-settings" });
  let reminders = 0,
    processed = 0;
  const oldSources = await legacySourceSet(p);
  let taskPage = 1;
  for (;;) {
    const due = await p.find({
      collection: "workflow-tasks",
      where: {
        and: [
          { status: { equals: "open" } },
          { dueAt: { less_than_equal: now.toISOString() } },
          { id: { not_in: oldSources.tasks } },
        ],
      },
      limit: 100,
      page: taskPage,
      depth: 0,
      sort: "dueAt",
    });
    for (const t of due.docs) {
      // Policy review thresholds own their in-app notifications; never send generic mail.
      if (relationID(t.policyGroup) || t.key.startsWith("policy-review:")) continue;
      const event = {
        key: reminderKey(t.id, t.dueAt!),
        type: "task-due" as const,
        inquiry: relationID(t.inquiry),
        contentDraft: relationID(t.contentDraft),
        recipient: relationID(t.assignee),
        title: `待办到期：${t.title}`,
      };
      if (await enqueueWorkflowEvent(payload, event)) reminders++;
      if (
        settings.escalationEnabled &&
        Date.parse(t.dueAt!) + (settings.escalationHours || 24) * 3600000 <= now.getTime()
      ) {
        const managers = await p.find({
          collection: "staff",
          where: {
            or: [
              { role: { in: ["admin", "manager"] } },
              { additionalRoles: { contains: "manager" } },
            ],
          },
          limit: 100,
          depth: 0,
        });
        for (const m of managers.docs)
          if (await visible(p, m, t))
            await enqueueWorkflowEvent(payload, {
              ...event,
              key: reminderKey(t.id, t.dueAt!, `escalation:${m.id}`),
              type: "task-escalated",
              recipient: m.id,
              title: `逾期待办：${t.title}`,
            });
      }
    }
    if (!due.hasNextPage) break;
    taskPage++;
  }
  const jobs = await p.find({
    collection: "workflow-mail-jobs",
    where: {
      and: [
        { id: { not_in: oldSources.mail.map((j) => j.id) } },
        {
          or: [
            {
              and: [
                { status: { in: ["queued", "retry", "uncertain"] } },
                { nextAt: { less_than_equal: now.toISOString() } },
              ],
            },
            {
              and: [
                { status: { equals: "running" } },
                { leaseUntil: { less_than: now.toISOString() } },
              ],
            },
          ],
        },
      ],
    },
    limit: 25,
    depth: 0,
  });
  for (const j of jobs.docs) {
    const lease = randomUUID();
    let dispatchReserved = false,
      transportStarted = false,
      sourceReadFailed = false;
    const claimed = await updateMailJob(payload, j.id, async (current, req) => {
      if (current.updatedAt !== j.updatedAt) return null;
      try {
        if (await isManagedMailSource(payload, current, req)) return null;
      } catch {
        // An unknown source must not reserve transport or consume a send attempt.
        sourceReadFailed = true;
        const uncertain = ["uncertain", "running"].includes(current.status);
        const terminal =
          (current.attempts ?? 0) >= 5 || Date.now() - Date.parse(current.createdAt) > 23 * 3600000;
        return {
          status: uncertain ? "uncertain" : terminal ? "failed" : "retry",
          lease: null,
          leaseUntil: null,
          nextAt: terminal
            ? null
            : new Date(
                Date.now() + Math.min(3600000, 30000 * 2 ** (current.attempts ?? 0)),
              ).toISOString(),
        };
      }
      if (settings.emailEnabled && configuredMailEnabled()) {
        const wait = await admitDispatch(
          async (statement) =>
            (await executeSQL(payload, (await req.transactionID)!, statement)).rows,
          `workflow:${lease}`,
          70000,
        );
        if (wait) return null;
        dispatchReserved = process.env.APP_ENV === "local";
      }
      return {
        status: "running",
        lease,
        leaseUntil: new Date(Date.now() + 60000).toISOString(),
        attempts: (current.attempts || 0) + 1,
      };
    });
    if (!claimed) continue;
    if (sourceReadFailed) {
      processed++;
      continue;
    }
    const deliver = (message: MailMessage) =>
      withLocalTransport(payload, `workflow:${lease}`, () => {
        transportStarted = true;
        return sendConfiguredMail(message);
      });
    let result: MailResult = { status: "failed" };
    // Never retry beyond provider's 24-hour idempotency window; uncertain delivery needs manual review.
    if (Date.now() - Date.parse(j.createdAt) > 23 * 3600000 || j.attempts! >= 5)
      result = {
        status: j.status === "uncertain" || j.status === "running" ? "uncertain" : "failed",
      };
    else {
      try {
        if (j.customerNotification) {
          const n = await p.findByID({
            collection: "workflow-customer-notifications",
            id: relationID(j.customerNotification)!,
            depth: 0,
          });
          const customer = await p.findByID({
            collection: "customer-accounts",
            id: relationID(n.customer)!,
            depth: 0,
          });
          let allowed = false;
          try {
            await customerOwnsInquiry(p, customer, relationID(n.inquiry));
            allowed = true;
          } catch {}
          if (!settings.emailEnabled || !configuredMailEnabled() || !allowed)
            result = { status: "disabled" };
          else {
            const inquiry = await p.findByID({
              collection: "inquiries",
              id: relationID(n.inquiry)!,
              depth: 0,
            });
            const copy = customerNotificationText(inquiry.locale);
            const origin = process.env.APP_URL;
            const link =
              origin && /^https?:\/\//.test(origin)
                ? new URL(`/${copy.locale}/account`, origin).toString()
                : `/${copy.locale}/account`;
            result = await deliver({
              to: customer.email,
              subject: copy.subject,
              text: `${copy.text}\n${link}`,
              idempotencyKey: j.key,
            });
          }
        } else {
          const n = await p.findByID({
            collection: "workflow-notifications",
            id: relationID(j.notification)!,
            depth: 0,
          });
          const staff = await p.findByID({
            collection: "staff",
            id: relationID(n.recipient)!,
            depth: 0,
          });
          result =
            !settings.emailEnabled || !configuredMailEnabled() || !(await visible(p, staff, n))
              ? { status: "disabled" }
              : await deliver({
                  to: staff.email,
                  subject: "华伴待办提醒",
                  text: "您有新的站内通知，请登录华伴工作台查看。",
                  idempotencyKey: j.key,
                });
        }
      } catch {
        result = { status: "retry" };
      }
    }
    if (dispatchReserved && !transportStarted)
      await withLocalTransport(payload, `workflow:${lease}`, async () => ({ status: "disabled" }));
    const terminal = j.attempts! >= 5 || Date.now() - Date.parse(j.createdAt) > 23 * 3600000;
    await updateMailJob(payload, j.id, (current) =>
      current.lease === lease
        ? {
            status: result.status,
            providerId: result.providerId,
            lease: null,
            leaseUntil: null,
            nextAt: terminal
              ? null
              : new Date(
                  Date.now() +
                    Math.max(
                      result.retryAfterMs || 0,
                      Math.min(3600000, 30000 * 2 ** (j.attempts || 0)),
                    ),
                ).toISOString(),
          }
        : null,
    );
    processed++;
  }
  return { reminders, processed };
}

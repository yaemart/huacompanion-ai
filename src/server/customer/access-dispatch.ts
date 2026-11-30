import type { Payload } from "payload";
import type { WorkflowMailJob } from "../../../payload-types";
import { relationID } from "../../cms/access";
import { customerNotificationText } from "../../lib/workflow";
import { transactionSession, executeSQL } from "../db-types";
import { isManagedMailSource } from "../crm/followup-sources";
import { admitDispatch, withLocalTransport } from "../local-mail-dispatch";
import { configuredMailEnabled, sendConfiguredMail, type MailResult } from "../workflow/mail";
import { notificationAccess } from "./access-notifications";
import type { TxReq } from "./access-types";
export type CustomerMailClaim =
  | { kind: "skip" | "disabled" | "deferred" }
  | { kind: "claimed"; lease: string; to: string; locale: string; idempotencyKey: string };
async function mailTransaction<T>(p: Payload, fn: (req: TxReq) => Promise<T>) {
  const id = await p.db.beginTransaction({ isolationLevel: "read committed" });
  if (!id) throw Error("Mail transaction required");
  try {
    const db = transactionSession(p, id).db;
    for (const lock of [726281, 726283, 726282])
      await db.execute(`SELECT pg_advisory_xact_lock(${lock})`);
    const result = await fn({ transactionID: id });
    await p.db.commitTransaction(id);
    return result;
  } catch (error) {
    await p.db.rollbackTransaction(id);
    throw error;
  }
}
const terminal = (j: WorkflowMailJob) =>
  (j.attempts ?? 0) >= 5 || Date.now() - Date.parse(j.createdAt) > 23 * 3600000;
const uncertain = (j: WorkflowMailJob) => ["uncertain", "running"].includes(j.status);
function outcome(j: WorkflowMailJob, status: MailResult["status"], wait = 0) {
  return {
    status,
    lease: null,
    leaseUntil: null,
    nextAt:
      terminal(j) || ["sent", "disabled", "failed"].includes(status)
        ? null
        : new Date(
            Date.now() + Math.max(wait, Math.min(3600000, 30000 * 2 ** (j.attempts ?? 0))),
          ).toISOString(),
  };
}
async function source(p: Payload, j: WorkflowMailJob, req: TxReq) {
  if (j.notification || !relationID(j.customerNotification))
    throw Error("Invalid customer mail source");
  const n = await p.findByID({
    collection: "workflow-customer-notifications",
    id: relationID(j.customerNotification)!,
    depth: 0,
    req,
  });
  const id = Number(relationID(n.customer));
  if (!id) throw Error("Invalid mail owner");
  if (
    !(await p.findGlobal({ slug: "workflow-settings", req })).emailEnabled ||
    !configuredMailEnabled() ||
    !(await notificationAccess(p, id, n.id, req)).allowed
  )
    return null;
  const c = await p.findByID({ collection: "customer-accounts", id, depth: 0, req });
  const q = await p.findByID({
    collection: "inquiries",
    id: relationID(n.inquiry)!,
    depth: 0,
    req,
  });
  return { to: c.email, locale: customerNotificationText(q.locale).locale, idempotencyKey: j.key };
}
export async function claimCustomerAccessMail(
  p: Payload,
  jobID: number,
  expectedUpdatedAt: string,
  lease: string,
): Promise<CustomerMailClaim> {
  return mailTransaction(p, async (req) => {
    const j = await p.findByID({ collection: "workflow-mail-jobs", id: jobID, depth: 0, req });
    if (
      j.updatedAt !== expectedUpdatedAt ||
      !(["queued", "retry", "uncertain"].includes(j.status)
        ? j.nextAt && Date.parse(j.nextAt) <= Date.now()
        : j.status === "running" && j.leaseUntil && Date.parse(j.leaseUntil) < Date.now())
    )
      return { kind: "skip" };
    const save = (data: Partial<WorkflowMailJob>) =>
      p.update({ collection: "workflow-mail-jobs", id: j.id, data, req });
    let recipient;
    try {
      if (await isManagedMailSource(p, j, req)) return { kind: "skip" };
      recipient = await source(p, j, req);
    } catch {
      await save(outcome(j, uncertain(j) ? "uncertain" : terminal(j) ? "failed" : "retry"));
      return { kind: "deferred" };
    }
    if (!recipient || terminal(j)) {
      await save(outcome(j, !recipient ? "disabled" : uncertain(j) ? "uncertain" : "failed"));
      return { kind: "disabled" };
    }
    const wait = await admitDispatch(
      async (s) => (await executeSQL(p, (await req.transactionID)!, s)).rows,
      `workflow:${lease}`,
      70000,
    );
    if (wait) return { kind: "skip" };
    await save({
      status: "running",
      lease,
      leaseUntil: new Date(Date.now() + 60000).toISOString(),
      attempts: (j.attempts ?? 0) + 1,
    });
    return { kind: "claimed", lease, ...recipient };
  });
}
export async function recheckCustomerMail(
  p: Payload,
  jobID: number,
  lease: string,
  expected?: Extract<CustomerMailClaim, { kind: "claimed" }>,
): Promise<boolean> {
  return mailTransaction(p, async (req) => {
    const j = await p.findByID({ collection: "workflow-mail-jobs", id: jobID, req, depth: 0 });
    if (
      j.status !== "running" ||
      j.lease !== lease ||
      !j.leaseUntil ||
      Date.parse(j.leaseUntil) <= Date.now()
    )
      return false;
    if (Date.now() - Date.parse(j.createdAt) > 23 * 3600000 || (j.attempts ?? 0) > 5) {
      await p.update({
        collection: "workflow-mail-jobs",
        id: jobID,
        req,
        data: outcome(j, "uncertain"),
      });
      return false;
    }
    const recipient = await source(p, j, req);
    if (
      recipient &&
      (!expected ||
        ["to", "locale", "idempotencyKey"].every(
          (k) => recipient[k as keyof typeof recipient] === expected[k as keyof typeof recipient],
        )) &&
      !(await isManagedMailSource(p, j, req))
    )
      return true;
    await p.update({
      collection: "workflow-mail-jobs",
      id: jobID,
      req,
      data: outcome(j, "disabled"),
    });
    return false;
  });
}
export async function dispatchCustomerAccessMail(
  p: Payload,
  job: WorkflowMailJob,
  lease: string,
): Promise<boolean> {
  const release = () =>
    withLocalTransport(p, `workflow:${lease}`, async () => ({ status: "disabled" }));
  let claim: CustomerMailClaim;
  try {
    claim = await claimCustomerAccessMail(p, job.id, job.updatedAt, lease);
  } catch {
    await release().catch(() => {});
    return false;
  }
  if (claim.kind !== "claimed") return claim.kind !== "skip";
  let result: MailResult;
  let transportStarted = false;
  try {
    if (!(await recheckCustomerMail(p, job.id, lease, claim))) {
      await release();
      return true;
    }
    const copy = customerNotificationText(claim.locale),
      origin = process.env.APP_URL;
    const link =
      origin && /^https?:\/\//.test(origin)
        ? new URL(`/${copy.locale}/account`, origin).toString()
        : `/${copy.locale}/account`;
    result = await withLocalTransport(p, `workflow:${lease}`, () => {
      transportStarted = true;
      return sendConfiguredMail({
        to: claim.to,
        subject: copy.subject,
        text: `${copy.text}\n${link}`,
        idempotencyKey: claim.idempotencyKey,
      });
    });
  } catch {
    result = { status: transportStarted || uncertain(job) ? "uncertain" : "retry" };
    await release().catch(() => {});
  }
  try {
    await mailTransaction(p, async (req) => {
      const current = await p.findByID({
        collection: "workflow-mail-jobs",
        id: job.id,
        depth: 0,
        req,
      });
      if (current.status === "running" && current.lease === lease)
        await p.update({
          collection: "workflow-mail-jobs",
          id: job.id,
          req,
          data: {
            ...outcome(current, result.status, result.retryAfterMs),
            providerId: result.providerId,
          },
        });
    });
  } catch {
    /* Leave committed lease recovery to the existing idempotent retry window. */
  }
  return true;
}

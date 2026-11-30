import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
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
  | {
      kind: "claimed";
      lease: string;
      to: string;
      locale: string;
      idempotencyKey: string;
      deadline: number;
      previouslyUncertain: boolean;
      attempt: number;
    };
class SourceReadFailure extends Error {}
async function mailTransaction<T>(p: Payload, fn: (req: TxReq) => Promise<T>) {
  const id = await p.db.beginTransaction({ isolationLevel: "read committed" });
  if (!id) throw Error("Mail transaction required");
  const req = { transactionID: id };
  try {
    for (const lock of [726281, 726283, 726282])
      await transactionSession(p, id).db.execute(`SELECT pg_advisory_xact_lock(${lock})`);
    const result = await fn(req);
    if (req.transactionID !== id || !transactionSession(p, id))
      throw Error("Mail transaction lost");
    await p.db.commitTransaction(id);
    return result;
  } catch (error) {
    await p.db.rollbackTransaction(id);
    throw error;
  }
}
const job = (p: Payload, id: number, req: TxReq) =>
  p.findByID({ collection: "workflow-mail-jobs", id, depth: 0, req });
async function put(p: Payload, id: number, data: Partial<WorkflowMailJob>, req: TxReq) {
  if (!(await req.transactionID) || !transactionSession(p, (await req.transactionID)!))
    throw Error("Mail transaction lost");
  await p.update({ collection: "workflow-mail-jobs", id, data, req });
}
async function persisted(p: Payload, id: number, lease: string) {
  return (
    (
      await (p.db as unknown as PostgresAdapter).pool.query(
        "SELECT 1 FROM workflow_mail_jobs WHERE id=$1 AND status='running' AND lease=$2",
        [id, lease],
      )
    ).rowCount === 1
  );
}
const terminal = (j: WorkflowMailJob) =>
  (j.attempts ?? 0) >= 5 || Date.now() - Date.parse(j.createdAt) > 23 * 3600000;
const uncertain = (j: WorkflowMailJob) => ["uncertain", "running"].includes(j.status);
const deadline = (j: WorkflowMailJob) =>
  Math.min(Date.parse(j.createdAt) + 23 * 3600000, Date.parse(j.leaseUntil ?? ""));
function outcome(
  j: WorkflowMailJob,
  status: MailResult["status"],
  wait = 0,
  attempt = j.attempts ?? 0,
) {
  return {
    status,
    lease: null,
    leaseUntil: null,
    nextAt:
      terminal(j) || ["sent", "disabled", "failed"].includes(status)
        ? null
        : new Date(
            Date.now() + Math.max(wait, Math.min(3600000, 30000 * 2 ** attempt)),
          ).toISOString(),
  };
}
function denied(j: WorkflowMailJob, unknown: boolean) {
  return { ...outcome(j, unknown ? "uncertain" : "disabled"), nextAt: null };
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
function eligible(j: WorkflowMailJob, version: string) {
  return (
    j.updatedAt === version &&
    (["queued", "retry", "uncertain"].includes(j.status)
      ? j.nextAt && Date.parse(j.nextAt) <= Date.now()
      : j.status === "running" && j.leaseUntil && Date.parse(j.leaseUntil) < Date.now())
  );
}
export async function claimCustomerAccessMail(
  p: Payload,
  jobID: number,
  expectedUpdatedAt: string,
  lease: string,
): Promise<CustomerMailClaim> {
  let result: CustomerMailClaim;
  try {
    result = await mailTransaction(p, async (req): Promise<CustomerMailClaim> => {
      const j = await job(p, jobID, req);
      if (!eligible(j, expectedUpdatedAt)) return { kind: "skip" };
      let recipient;
      try {
        if (await isManagedMailSource(p, j, req)) return { kind: "skip" };
        recipient = await source(p, j, req);
      } catch {
        throw new SourceReadFailure();
      }
      if (!recipient || terminal(j)) {
        await put(
          p,
          j.id,
          !recipient
            ? denied(j, uncertain(j))
            : { ...outcome(j, uncertain(j) ? "uncertain" : "failed"), nextAt: null },
          req,
        );
        return { kind: "disabled" };
      }
      if (
        await admitDispatch(
          async (s) => (await executeSQL(p, (await req.transactionID)!, s)).rows,
          `workflow:${lease}`,
          70000,
        )
      )
        return { kind: "skip" };
      const leaseUntil = new Date(Date.now() + 60000).toISOString();
      await put(
        p,
        j.id,
        { status: "running", lease, leaseUntil, attempts: (j.attempts ?? 0) + 1 },
        req,
      );
      return {
        kind: "claimed",
        lease,
        ...recipient,
        deadline: deadline({ ...j, leaseUntil }),
        previouslyUncertain: uncertain(j),
        attempt: j.attempts ?? 0,
      };
    });
  } catch (error) {
    if (!(error instanceof SourceReadFailure)) throw error;
    return mailTransaction(p, async (req) => {
      const j = await job(p, jobID, req);
      if (!eligible(j, expectedUpdatedAt)) return { kind: "skip" };
      await put(
        p,
        j.id,
        outcome(j, uncertain(j) ? "uncertain" : terminal(j) ? "failed" : "retry"),
        req,
      );
      return { kind: "deferred" };
    });
  }
  return result.kind === "claimed" && !(await persisted(p, jobID, lease))
    ? { kind: "deferred" }
    : result;
}
export async function recheckCustomerMail(
  p: Payload,
  jobID: number,
  lease: string,
  expected?: Extract<CustomerMailClaim, { kind: "claimed" }>,
): Promise<boolean> {
  const approved = await mailTransaction(p, async (req) => {
    const j = await job(p, jobID, req);
    if (j.status !== "running" || j.lease !== lease) return false;
    const recipient = await source(p, j, req);
    if (!Number.isFinite(deadline(j)) || deadline(j) <= Date.now()) {
      await put(p, jobID, { ...outcome(j, "uncertain"), nextAt: null }, req);
      return false;
    }
    if (
      !recipient ||
      (expected &&
        ["to", "locale", "idempotencyKey"].some(
          (k) => recipient[k as keyof typeof recipient] !== expected[k as keyof typeof recipient],
        )) ||
      (await isManagedMailSource(p, j, req))
    ) {
      await put(p, jobID, denied(j, expected?.previouslyUncertain ?? true), req);
      return false;
    }
    await put(p, jobID, { lease: `approved:${lease}` }, req);
    return true;
  });
  // Positive readback is required: Payload's normal COMMIT return does not prove durability.
  return approved && (await persisted(p, jobID, `approved:${lease}`));
}
export async function dispatchCustomerAccessMail(
  p: Payload,
  j: WorkflowMailJob,
  lease: string,
): Promise<boolean> {
  const release = () =>
    withLocalTransport(p, `workflow:${lease}`, async () => ({ status: "disabled" }));
  let claim: CustomerMailClaim;
  try {
    claim = await claimCustomerAccessMail(p, j.id, j.updatedAt, lease);
  } catch {
    await release().catch(() => {});
    return false;
  }
  if (claim.kind !== "claimed") return claim.kind !== "skip";
  let result: MailResult,
    transportStarted = false;
  try {
    if (!(await recheckCustomerMail(p, j.id, lease, claim))) {
      await release();
      result = { status: "uncertain" };
    } else {
      const copy = customerNotificationText(claim.locale),
        origin = process.env.APP_URL;
      const link =
        origin && /^https?:\/\//.test(origin)
          ? new URL(`/${copy.locale}/account`, origin).toString()
          : `/${copy.locale}/account`;
      result = await withLocalTransport(p, `workflow:${lease}`, () => {
        if (Date.now() >= claim.deadline) return Promise.resolve({ status: "uncertain" });
        transportStarted = true;
        return sendConfiguredMail({
          to: claim.to,
          subject: copy.subject,
          text: `${copy.text}\n${link}`,
          idempotencyKey: claim.idempotencyKey,
        });
      });
    }
  } catch {
    result = { status: transportStarted || claim.previouslyUncertain ? "uncertain" : "retry" };
    await release().catch(() => {});
  }
  try {
    await mailTransaction(p, async (req) => {
      const current = await job(p, j.id, req);
      if (
        current.status === "running" &&
        [lease, `approved:${lease}`].includes(current.lease ?? "")
      )
        await put(
          p,
          j.id,
          {
            ...outcome(current, result.status, result.retryAfterMs, claim.attempt),
            providerId: result.providerId,
          },
          req,
        );
    });
  } catch {
    /* Existing lease recovery retains the original provider key after an unknown commit. */
  }
  return true;
}

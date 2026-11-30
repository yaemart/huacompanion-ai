import assert from "node:assert/strict";
import {
  enqueueWorkflowEvent,
  customerWorkflowRead,
  customerWorkflowMarkRead,
} from "../../src/server/workflow/service";
import { randomUUID } from "node:crypto";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { businessCustomer, businessCase } from "../helpers/customer-business-fixture";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional workflow admin",
      email: `${randomUUID()}@example.invalid`,
      password: randomUUID(),
      role: "admin",
      active: true,
    },
  });
  const customerFixture = await businessCustomer(p, false);
  const unverified = await businessCustomer(p, false);
  await p.update({
    collection: "customer-accounts",
    id: unverified.account.id,
    data: { verifiedAt: null },
  });
  const f = await businessCase(p, admin);
  const customer = customerFixture.identity;
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  await p.updateGlobal({ slug: "workflow-settings", data: { emailEnabled: true } });
  let linkID = 0;
  for (const c of [customerFixture, unverified]) {
    const link = await p.create({
      collection: "customer-inquiry-links",
      data: {
        customer: c.account.id,
        inquiry: f.inquiry.id,
        active: true,
        verificationReason: "Fictional verified workflow link",
        verifiedBy: admin.id,
        verifiedAt: new Date().toISOString(),
        dedupe: randomUUID(),
      },
    });
    if (c === customerFixture) linkID = link.id;
  }
  const prefix = randomUUID();
  const records = async <
    S extends "workflow-tasks" | "workflow-mail-jobs" | "workflow-customer-notifications",
  >(
    collection: S,
  ) =>
    (
      await p.find({
        collection,
        where:
          collection === "workflow-customer-notifications"
            ? { customer: { equals: customer.id } }
            : collection === "workflow-tasks"
              ? { inquiry: { equals: f.inquiry.id } }
              : { customerNotification: { exists: true } },
        limit: 100,
        depth: 0,
      })
    ).docs;
  await enqueueWorkflowEvent(p, {
    key: `${prefix}:quote-1`,
    type: "quote-sent",
    inquiry: f.inquiry.id,
    title: "Internal title must not reach customer",
  });
  await enqueueWorkflowEvent(p, {
    key: `${prefix}:quote-1`,
    type: "quote-sent",
    inquiry: f.inquiry.id,
    title: "Internal title must not reach customer",
  });
  assert.equal((await records("workflow-customer-notifications")).length, 1);
  const noticeID = (await records("workflow-customer-notifications"))[0].id;
  const jobs = (await records("workflow-mail-jobs")).filter(
    (j) => Number(j.customerNotification) === noticeID,
  );
  assert.equal(jobs.length, 1);
  assert.equal((await records("workflow-customer-notifications"))[0].title, "Business update");
  assert.equal(
    jobs[0].customerNotification,
    (await records("workflow-customer-notifications"))[0].id,
  );

  const notifications = await customerWorkflowRead(p, customer);
  assert.equal(notifications.length, 1);
  assert.equal(JSON.stringify(notifications).includes("private@example.invalid"), false);
  await assert.rejects(() => customerWorkflowMarkRead(p, unverified.identity, notifications[0].id));
  await customerWorkflowMarkRead(p, customer, notifications[0].id);
  assert.ok((await records("workflow-customer-notifications"))[0].readAt);
  await p.update({ collection: "customer-inquiry-links", id: linkID, data: { active: false } });
  assert.equal((await customerWorkflowRead(p, customer)).length, 0);
  await assert.rejects(() => customerWorkflowMarkRead(p, customer, notifications[0].id));
  await enqueueWorkflowEvent(p, {
    key: `${prefix}:quote-old`,
    type: "quote-sent",
    inquiry: f.inquiry.id,
    title: "报价",
    dueAt: "2099-01-01",
  });
  await enqueueWorkflowEvent(p, {
    key: `${prefix}:other-task`,
    type: "customer-reply",
    inquiry: f.inquiry.id,
    title: "客户回复",
  });
  await enqueueWorkflowEvent(p, {
    key: `${prefix}:quote-new`,
    type: "quote-sent",
    inquiry: f.inquiry.id,
    title: "新版报价",
    dueAt: "2099-02-01",
  });
  assert.equal(
    (await records("workflow-tasks")).find((t) => t.key === `${prefix}:quote-old`)!.status,
    "done",
  );
  assert.equal(
    (await records("workflow-tasks")).find((t) => t.key === `${prefix}:quote-new`)!.status,
    "open",
  );
  assert.equal(
    (await records("workflow-tasks")).find((t) => t.key === `${prefix}:other-task`)!.status,
    "open",
  );
  await enqueueWorkflowEvent(p, {
    key: `${prefix}:quote-old`,
    type: "quote-sent",
    inquiry: f.inquiry.id,
    title: "旧事件重放",
    dueAt: "2099-01-01",
  });
  assert.equal(
    (await records("workflow-tasks")).find((t) => t.key === `${prefix}:quote-new`)!.status,
    "open",
  );
  await enqueueWorkflowEvent(p, {
    key: `${prefix}:quote-confirm`,
    type: "quote-confirmed",
    inquiry: f.inquiry.id,
    title: "已确认",
  });
  assert.equal(
    (await records("workflow-tasks")).find((t) => t.key === `${prefix}:quote-new`)!.status,
    "done",
  );
  assert.equal(
    (await records("workflow-tasks")).find((t) => t.key === `${prefix}:other-task`)!.status,
    "open",
  );
  console.log(
    "PASS quote replacement/confirmation closes only previous quote tasks; stale event cannot close newer task",
  );
  console.log(
    "PASS customer workflow verified linked dedupe, generic copy, email job, notification ownership, revoked link",
  );
} finally {
  await p.destroy();
}
process.exit(0);

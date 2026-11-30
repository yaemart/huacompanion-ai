import { relationID } from "../../src/cms/access";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import {
  businessCustomer,
  businessCase,
  businessGrant,
} from "../helpers/customer-business-fixture";
import { databaseFingerprints } from "../helpers/database-fingerprints";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const columns = await pool.query(
    "SELECT table_name FROM information_schema.columns WHERE table_name IN ('workflow_events','workflow_customer_notifications') AND column_name='service_case_id'",
  );
  assert.equal(
    columns.rowCount,
    2,
    "both authoritative notification targets need real migrated columns",
  );
  const { readAccessNotifications, markAccessNoticeRead, notificationAccess } =
    await import("../../src/server/customer/access-notifications");
  const { accessTransaction } = await import("../../src/server/customer/access-transaction");
  const { enqueueWorkflowEvent, customerWorkflowRead } =
    await import("../../src/server/workflow/service");
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional notice admin",
      email: `${randomUUID()}@example.invalid`,
      password: randomUUID(),
      role: "admin",
      active: true,
    },
  });
  await (await import("../helpers/customer-notice-regressions")).noticeMigrationRoundTrip(p, admin);
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  await p.updateGlobal({ slug: "workflow-settings", data: { emailEnabled: true } });
  const customer = await businessCustomer(p),
    inquiryOnly = await businessCustomer(p),
    legacy = await businessCustomer(p, false),
    f = await businessCase(p, admin);
  await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
  await businessGrant(p, admin, inquiryOnly.account.id, "inquiry", f.inquiry.id);
  await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: legacy.account.id,
      inquiry: f.inquiry.id,
      active: true,
      verificationReason: "Fictional notice legacy verification",
      verifiedBy: admin.id,
      verifiedAt: new Date().toISOString(),
      dedupe: randomUUID(),
    },
  });
  const event = {
    key: randomUUID(),
    type: "quote-sent" as const,
    inquiry: f.inquiry.id,
    serviceCase: f.c.id,
    title: "SECRET EMPLOYEE TITLE",
  };
  const emitted = await enqueueWorkflowEvent(p, event);
  assert.ok(emitted);
  assert.equal(relationID(emitted.serviceCase), f.c.id);
  const notices = (
    await p.find({
      collection: "workflow-customer-notifications",
      where: { key: { like: event.key } },
      depth: 0,
    })
  ).docs;
  assert.deepEqual(
    notices.map((n) => n.customer).sort((a, b) => Number(a) - Number(b)),
    [customer.account.id, legacy.account.id].sort((a, b) => a - b),
  );
  assert.ok(notices.every((n) => n.serviceCase === f.c.id && n.title === "Business update"));
  const before = await databaseFingerprints(pool);
  await enqueueWorkflowEvent(p, event);
  assert.deepEqual(await databaseFingerprints(pool), before);
  const page = await readAccessNotifications(p, customer.identity, { page: 1, limit: 25 });
  assert.equal(page.totalDocs, 1);
  assert.deepEqual(page.docs[0].target, { kind: "service-case", id: f.c.id });
  assert.deepEqual(
    Object.keys(page.docs[0]).sort(),
    ["id", "type", "title", "target", "readAt", "createdAt"].sort(),
  );
  assert.equal(JSON.stringify(page).includes("SECRET"), false);
  assert.equal(
    (await readAccessNotifications(p, inquiryOnly.identity, { page: 1, limit: 25 })).totalDocs,
    0,
  );
  await assert.rejects(
    () => readAccessNotifications(p, { id: customer.account.id }, { page: 1, limit: 25 }),
    { status: 401 },
  );
  await assert.rejects(() => markAccessNoticeRead(p, inquiryOnly.identity, page.docs[0].id), {
    status: 404,
  });
  assert.deepEqual(
    await accessTransaction(p, "read", (req) =>
      notificationAccess(p, inquiryOnly.account.id, page.docs[0].id, req),
    ),
    { allowed: false, target: null },
  );
  assert.deepEqual(await markAccessNoticeRead(p, customer.identity, page.docs[0].id), { ok: true });
  const read = await databaseFingerprints(pool);
  await markAccessNoticeRead(p, customer.identity, page.docs[0].id);
  assert.deepEqual(await databaseFingerprints(pool), read);
  await (await import("../helpers/customer-notice-regressions")).noticeRegressions(p, admin);
  const old = await customerWorkflowRead(p, legacy.identity);
  assert.ok("inquiry" in old[0]);
  assert.equal(old[0].inquiry, f.inquiry.id);
  assert.equal("target" in old[0], false);
  await (await import("../helpers/customer-notice-review")).noticeReview(p, admin);
  console.log(
    "PASS D1c C1 notices: authoritative case targets, legacy recipients, view-only delivery, safe projection, no inquiry inheritance, strict owner/session and idempotent read",
  );
} finally {
  await p.destroy();
}
process.exit(0);

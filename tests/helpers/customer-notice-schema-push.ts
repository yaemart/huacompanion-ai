import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { businessCustomer, businessCase } from "./customer-business-fixture";
assertCrmTarget(process.env.DATABASE_URL ?? "");
assert.equal(process.env.HUA_DEMO_SCHEMA_PUSH, "true");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const keys = await pool.query(
    "SELECT confdeltype FROM pg_constraint WHERE conrelid IN ('workflow_events'::regclass,'workflow_customer_notifications'::regclass) AND confrelid='service_cases'::regclass",
  );
  assert.equal(keys.rowCount, 2);
  assert.ok(
    keys.rows.every((r) => r.confdeltype === "r"),
    "automatic Payload schema must actually RESTRICT both notice targets",
  );
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional push admin",
      email: `${randomUUID()}@example.invalid`,
      password: randomUUID(),
      role: "admin",
      active: true,
    },
  });
  const customer = await businessCustomer(p, false),
    f = await businessCase(p, admin);
  // Remove the fixture quote so only the notification FK can block this deletion.
  await p.update({ collection: "service-cases", id: f.c.id, data: { latestQuote: null } });
  await pool.query("DELETE FROM service_quotes WHERE service_case_id=$1", [f.c.id]);
  const event = await p.create({
    collection: "workflow-events",
    data: {
      key: randomUUID(),
      type: "case-stage",
      title: "Business update",
      inquiry: f.inquiry.id,
      serviceCase: f.c.id,
    },
  });
  await assert.rejects(
    () => pool.query("DELETE FROM service_cases WHERE id=$1", [f.c.id]),
    (e: unknown) => (e as { code?: string }).code === "23503",
  );
  await p.delete({ collection: "workflow-events", id: event.id });
  await p.create({
    collection: "workflow-customer-notifications",
    data: {
      key: randomUUID(),
      customer: customer.account.id,
      inquiry: f.inquiry.id,
      serviceCase: f.c.id,
      type: "case-stage",
      title: "Business update",
    },
  });
  await assert.rejects(
    () => pool.query("DELETE FROM service_cases WHERE id=$1", [f.c.id]),
    (e: unknown) => (e as { code?: string }).code === "23503",
  );
  console.log(
    "PASS C1 review: fresh automatic schema has both RESTRICT FKs; event-only and notice-only references prevent SQL deletion",
  );
} finally {
  await p.destroy();
}
process.exit(0);

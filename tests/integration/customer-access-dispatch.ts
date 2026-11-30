import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import {
  businessCustomer,
  businessCase,
  businessGrant,
} from "../helpers/customer-business-fixture";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { runWorkflowJobs } from "../../src/server/workflow/service";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional dispatch admin",
      email: `${randomUUID()}@example.invalid`,
      password: randomUUID(),
      role: "admin",
      active: true,
    },
  });
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  await p.updateGlobal({ slug: "workflow-settings", data: { emailEnabled: true } });
  const customer = await businessCustomer(p),
    f = await businessCase(p, admin);
  const grant = await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
  const n = await p.create({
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
  const job = await p.create({
    collection: "workflow-mail-jobs",
    data: {
      key: randomUUID(),
      customerNotification: n.id,
      status: "queued",
      attempts: 0,
      nextAt: new Date(0).toISOString(),
    },
  });
  let ready!: () => void, release!: () => void;
  const entered = new Promise<void>((r) => (ready = r)),
    gate = new Promise<void>((r) => (release = r));
  const paused = new Proxy(p, {
    get(target, key) {
      if (key !== "find") return Reflect.get(target, key);
      return async (args: Parameters<Payload["find"]>[0]) => {
        const rows = await p.find(args);
        if (args.collection === "workflow-mail-jobs" && rows.docs.some((x) => x.id === job.id)) {
          ready();
          await gate;
        }
        return rows;
      };
    },
  });
  const env = { ...process.env },
    oldFetch = globalThis.fetch;
  let calls = 0;
  Object.assign(process.env, {
    WORKFLOW_MAIL_ENABLED: "true",
    WORKFLOW_MAIL_API_KEY: "fictional-only",
    WORKFLOW_MAIL_FROM: "sender@example.invalid",
  });
  globalThis.fetch = async () => {
    calls++;
    return Response.json({ id: "fictional" });
  };
  try {
    const worker = runWorkflowJobs(paused);
    await entered;
    await accessTransaction(p, "write", (req) =>
      p.update({
        collection: "customer-grant-sources",
        id: grant.source.id,
        req,
        context: { customerAccessWriteToken },
        data: {
          revokedAt: new Date().toISOString(),
          revokedBy: admin.id,
          revocationReason: "Fictional dispatch revocation",
        },
      }),
    );
    const before = await pool.query("SELECT * FROM local_mail_dispatch");
    release();
    await worker;
    const actual = await p.findByID({ collection: "workflow-mail-jobs", id: job.id });
    assert.equal(calls, 0);
    assert.equal(actual.status, "disabled");
    assert.equal(actual.attempts, 0, "revoked selected job must not consume a send attempt");
    assert.deepEqual((await pool.query("SELECT * FROM local_mail_dispatch")).rows, before.rows);
  } finally {
    release();
    globalThis.fetch = oldFetch;
    for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k];
    Object.assign(process.env, env);
  }
  await (await import("../helpers/customer-dispatch-regressions")).dispatchRegressions(p, admin);
  await (await import("../helpers/customer-dispatch-review")).dispatchReview(p, admin);
  console.log(
    "PASS C2 selected customer job revocation: no provider, no attempts and no dispatch admission",
  );
} finally {
  await p.destroy();
}
process.exit(0);

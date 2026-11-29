import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
assertCrmTarget(process.env.DATABASE_URL ?? "");
if (process.env.HUA_CRM_ISOLATED !== "true") throw Error("Isolated CRM regression only");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const { publishFictionalSharedMailPolicy, selectedPolicy } =
    await import("../helpers/policy-email-fixtures");
  await publishFictionalSharedMailPolicy(
    p,
    { ...selectedPolicy, countryCode: "DE" },
    "crm-dispatch-fiction",
  );
  const { testLocalMailDispatch } = await import("./local-mail-dispatch");
  await testLocalMailDispatch(p, new URL(process.env.DATABASE_URL!));
  const { runWorkflowJobs } = await import("../../src/server/workflow/service");
  const admin = (await p.find({ collection: "staff", limit: 1, depth: 0 })).docs[0];
  await p.updateGlobal({ slug: "workflow-settings", data: { emailEnabled: false } });
  const notices: number[] = [];
  const jobs = [];
  for (let i = 0; i < 2; i++) {
    const notice = await p.create({
      collection: "workflow-notifications",
      data: { key: randomUUID(), recipient: admin.id, title: "Fictional batch isolation" },
    });
    notices.push(notice.id);
    jobs.push(
      await p.create({
        collection: "workflow-mail-jobs",
        data: {
          key: randomUUID(),
          notification: notice.id,
          status: "queued",
          attempts: 0,
          nextAt: new Date(Date.now() - 1000).toISOString(),
        },
      }),
    );
  }
  const proxy = new Proxy(p, {
    get(target, key) {
      if (key === "findByID")
        return (args: Parameters<typeof p.findByID>[0]) => {
          if (args.collection === "workflow-notifications" && Number(args.id) === notices[0])
            throw Error("fictional per-job source fault");
          return target.findByID(args);
        };
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const oldFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw Error("No real transport in isolated test");
  };
  try {
    const result = await runWorkflowJobs(proxy);
    assert.equal(result.processed, 2);
    const failed = await p.findByID({ collection: "workflow-mail-jobs", id: jobs[0].id });
    const healthy = await p.findByID({ collection: "workflow-mail-jobs", id: jobs[1].id });
    assert.equal(failed.status, "retry");
    assert.equal(failed.attempts, 0);
    assert.equal(healthy.status, "disabled");
    assert.equal(healthy.attempts, 1);
    assert.equal(calls, 0);
    console.log(
      "PASS workflow source read fault: no send attempt or transport, later jobs continue",
    );
  } finally {
    globalThis.fetch = oldFetch;
  }
} finally {
  await p.destroy();
}
process.exit(0);

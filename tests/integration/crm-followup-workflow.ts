import { businessCustomer } from "../helpers/customer-business-fixture";
import { followupList } from "../../src/server/crm/followup-read";
import { transactionSession } from "../../src/server/db-types";
import { changeInquiryStatus } from "../../src/server/inquiry-status";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { importLegacyFollowups } from "../../src/server/crm/followup-import";
import {
  enqueueWorkflowEvent,
  workflowRead,
  workflowAction,
  runWorkflowJobs,
  customerWorkflowRead,
} from "../../src/server/workflow/service";
import { readStaffToday } from "../../src/server/workflow/staff-today";
import { legacySourceSet } from "../../src/server/crm/followup-sources";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
const key = () => randomUUID();
try {
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "C2 workflow admin",
      email: `${key()}@example.invalid`,
      password: key(),
      role: "admin",
      active: true,
    },
  });
  const user = { ...admin, collection: "staff" as const },
    req = { user };
  const team = await p.create({ collection: "teams", data: { name: "C2 workflow team" } });
  const op = await p.create({
    collection: "staff",
    req,
    data: {
      name: "C2 workflow op",
      email: `${key()}@example.invalid`,
      password: key(),
      role: "operations",
      team: team.id,
      active: true,
    },
  });
  const actor = { ...op, collection: "staff" as const };
  const q = await p.create({
    collection: "inquiries",
    req,
    data: {
      reference: `C2-WORK-${key()}`,
      requestKey: key(),
      contentHash: key(),
      name: "C2 workflow fiction",
      email: "workflow@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "processing",
      team: team.id,
      owner: op.id,
      nextFollowUp: "2026-11-01T01:00:00Z",
    },
  });
  await p.updateGlobal({ slug: "workflow-settings", data: { emailEnabled: true } });
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  const fixture = await businessCustomer(p, false);
  const customer = fixture.account;
  await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: customer.id,
      inquiry: q.id,
      active: true,
      dedupe: `${customer.id}:${q.id}`,
      verifiedBy: admin.id,
      verifiedAt: new Date().toISOString(),
      verificationReason: "C2 workflow fictional authorization",
    },
  });
  const event = {
    key: `inquiry:${q.id}:followup:old`,
    type: "case-stage" as const,
    inquiry: q.id,
    recipient: op.id,
    title: "Old followup",
    dueAt: "2026-11-01T01:00:00Z",
  };
  await enqueueWorkflowEvent(p, event);
  const old = await legacySourceSet(p, undefined, q.id);
  assert.ok(old.tasks.length > 0);
  assert.ok(old.mail.length > 0);
  const history = await customerWorkflowRead(p, fixture.identity);
  await importLegacyFollowups(p, user, {
    action: "importLegacyFollowups",
    operationKey: key(),
    items: [{ inquiryID: q.id, expectedUpdatedAt: q.updatedAt, expectedSlotRevision: 0 }],
  });
  const suppressionAudits = await p.find({
    collection: "audit-events",
    where: { action: { equals: "crm-followup-source-disabled" } },
    pagination: false,
  });
  assert.equal(suppressionAudits.docs.length, old.mail.length);
  const view = await workflowRead(p, actor);
  assert.ok(
    !view.tasks.some((t) => Number(t.id) === old.tasks[0]),
    "managed old task must disappear before workflow paging",
  );
  assert.ok(!view.notifications.some((t) => old.notifications.includes(Number(t.id))));
  const adminView = await workflowRead(p, user);
  assert.ok(!adminView.mailJobs.some((j) => old.mail.some((m) => m.id === j.id)));
  await assert.rejects(
    () => workflowAction(p, actor, { action: "done", id: old.tasks[0] }),
    /主跟进|事项/,
  );
  const today = await readStaffToday(p, actor);
  assert.ok(!today.items.some((i) => i.id === `inquiry-${q.id}`));
  assert.ok(today.items.some((i) => i.id.startsWith("crm-followup:") && i.action.includes("核对")));
  assert.deepEqual(await customerWorkflowRead(p, fixture.identity), history);
  const count = await p.count({ collection: "workflow-events" });
  assert.equal(
    await enqueueWorkflowEvent(p, { ...event, key: `inquiry:${q.id}:followup:late` }),
    null,
  );
  assert.equal(
    await enqueueWorkflowEvent(p, {
      ...event,
      key: `task:${old.tasks[0]}:due:late`,
      type: "task-due",
    }),
    null,
  );
  assert.equal((await p.count({ collection: "workflow-events" })).totalDocs, count.totalDocs);
  await p.update({
    collection: "workflow-tasks",
    where: { id: { not_in: old.tasks } },
    data: { status: "done" },
  });
  const worker = await runWorkflowJobs(p);
  assert.equal(worker.reminders, 0);
  assert.deepEqual(await customerWorkflowRead(p, fixture.identity), history);
  await enqueueWorkflowEvent(p, {
    key: `inquiry:${q.id}:owner-change:keep`,
    type: "owner-changed",
    inquiry: q.id,
    recipient: op.id,
    title: "Unrelated owner source",
  });
  assert.ok((await workflowRead(p, actor)).tasks.some((t) => t.title === "Unrelated owner source"));

  const raceQ = await p.create({
    collection: "inquiries",
    req,
    data: {
      reference: `C2-RACE-${key()}`,
      requestKey: key(),
      contentHash: key(),
      name: "Fictional claim race",
      email: "race@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "processing",
      team: team.id,
      owner: op.id,
      nextFollowUp: "2026-11-01T01:00:00Z",
    },
  });
  const selected = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  const realFind = p.find.bind(p);
  let paused = false;
  p.find = (async (options: Parameters<typeof p.find>[0]) => {
    const result = await realFind(options);
    if (!paused && options.collection === "workflow-mail-jobs" && options.limit === 25) {
      paused = true;
      selected.resolve();
      await release.promise;
    }
    return result;
  }) as typeof p.find;
  const racingWorker = runWorkflowJobs(p);
  try {
    await selected.promise;
    const raceSources = await legacySourceSet(p, undefined, raceQ.id);
    await importLegacyFollowups(p, user, {
      action: "importLegacyFollowups",
      operationKey: key(),
      items: [{ inquiryID: raceQ.id, expectedUpdatedAt: raceQ.updatedAt, expectedSlotRevision: 0 }],
    });
    release.resolve();
    await racingWorker;
    for (const job of raceSources.mail) {
      const current = await p.findByID({ collection: "workflow-mail-jobs", id: job.id });
      assert.equal(current.attempts, 0);
      assert.equal(current.status, "disabled");
    }
  } finally {
    release.resolve();
    p.find = realFind;
    await racingWorker;
  }
  console.log(
    "PASS C2 worker race: selected obsolete mail is rechecked after cutover before attempt increment",
  );

  const todayQ = await p.create({
    collection: "inquiries",
    req,
    data: {
      reference: `TODAY-RACE-${key()}`,
      requestKey: key(),
      contentHash: key(),
      name: "Cutover read race",
      email: "today@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "processing",
      team: team.id,
      owner: op.id,
      nextFollowUp: "2026-11-01T01:00:00Z",
    },
  });
  const readBarrier = await p.db.beginTransaction();
  assert.ok(readBarrier);
  await transactionSession(p, readBarrier).db.execute("SELECT pg_advisory_xact_lock(726281)");
  const pool = p.db.pool;
  const waiters = async (n: number) => {
    const until = Date.now() + 10000;
    while (
      Number(
        (
          await pool.query(
            "SELECT count(*) AS n FROM pg_locks WHERE locktype='advisory' AND objid=726281 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
          )
        ).rows[0].n,
      ) < n
    ) {
      assert.ok(Date.now() < until);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const importing = importLegacyFollowups(p, user, {
    action: "importLegacyFollowups",
    operationKey: key(),
    items: [{ inquiryID: todayQ.id, expectedUpdatedAt: todayQ.updatedAt, expectedSlotRevision: 0 }],
  });
  await waiters(1);
  const reading = readStaffToday(p, actor);
  await waiters(2);
  await p.db.commitTransaction(readBarrier);
  await importing;
  const racedToday = await reading;
  assert.equal(
    racedToday.items.filter((i) => i.href === `/crm-center/followups?kind=inquiry&id=${todayQ.id}`)
      .length,
    1,
    "cutover snapshot must never combine old date and new primary",
  );
  await changeInquiryStatus(p, actor, {
    action: "close",
    id: todayQ.id,
    key: key(),
    updatedAt: todayQ.updatedAt,
    reason: "Close race fixture",
  });
  console.log(
    "PASS C2 today actual cutover race: one protected source snapshot, never old plus new item",
  );
  for (const inquiryID of [q.id, raceQ.id]) {
    for (let n = 0; n < 49; n++)
      await p.create({
        collection: "crm-followups",
        data: {
          reference: key(),
          anchorKind: "inquiry",
          inquiry: inquiryID,
          type: "adhoc",
          title: `Scoped followup ${n}`,
          dueAt: "2026-11-01T01:00:00Z",
          assignee: op.id,
          state: "pending",
          needsReview: false,
          revision: 1,
          createdBy: admin.id,
        },
      });
  }
  const capped = await readStaffToday(p, actor);
  assert.equal(capped.items.filter((i) => i.id.startsWith("crm-followup:")).length, 50);
  assert.equal(capped.followupHasMore, true);
  const beyondFirst = await followupList(p, actor, { kind: "inquiry", id: raceQ.id }, 3, 20);
  assert.ok(
    beyondFirst.total > 40 && beyondFirst.items.length > 0,
    "overflow original-inquiry entry must expose later task pages",
  );
  const hiddenOwner = await p.create({
    collection: "staff",
    req,
    data: {
      name: "Hidden scope owner",
      email: `${key()}@example.invalid`,
      password: key(),
      role: "operations",
      team: team.id,
      active: true,
    },
  });
  await p.update({ collection: "inquiries", id: raceQ.id, req, data: { owner: hiddenOwner.id } });
  const scoped = await readStaffToday(p, actor);
  assert.equal(scoped.items.filter((i) => i.id.startsWith("crm-followup:")).length, 50);
  assert.equal(scoped.followupHasMore, false);
  await p.update({ collection: "staff", id: op.id, req, data: { role: "manager" } });
  const roleChanged = await readStaffToday(p, actor);
  const prompts = roleChanged.items.filter((i) => i.id.startsWith("crm-followup:"));
  assert.equal(prompts.length, 50);
  assert.ok(prompts.every((i) => i.action.includes("核对") && i.dueAt === undefined));
  console.log(
    "PASS C2 today: bounded50/hasMore, hidden anchors excluded before page/count, changed operations role yields independent assignment prompts",
  );
  console.log(
    "PASS C2 workflow: managed old aliases/read/action/worker/mail suppressed; primary review today replaces legacy; delivered customer history and unrelated owner source preserved",
  );
} finally {
  await p.destroy();
}
process.exit(0);

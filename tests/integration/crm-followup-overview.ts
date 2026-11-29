import { followupList } from "../../src/server/crm/followup-read";
import {
  toggleFollowupSelection,
  captureFollowupAssignment,
} from "../../src/lib/crm-followup-selection";
import { followupAssignmentQueue } from "../../src/server/crm/followup-assignment-queue";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { crmAction } from "../../src/server/crm/service";
import { executeFollowup } from "../../src/server/crm/followups";
import { followupClientList, followupClientDetail } from "../../src/server/crm/followup-overview";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
const key = () => randomUUID();
const asOf = "2026-12-01T16:00:00.000Z",
  clock = () => Date.parse(asOf);
try {
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "C3 overview admin",
      email: `${key()}@example.invalid`,
      password: key(),
      role: "admin",
      active: true,
    },
  });
  const root = { ...admin, collection: "staff" as const },
    req = { user: root };
  const team = await p.create({ collection: "teams", data: { name: "C3 overview team" } });
  const person = (role: "operations" | "manager" | "editor") =>
    p.create({
      collection: "staff",
      req,
      data: {
        name: `C3 ${role}`,
        email: `${key()}@example.invalid`,
        password: key(),
        role,
        team: team.id,
        active: true,
      },
    });
  const op = await person("operations"),
    other = await person("operations"),
    manager = await person("manager"),
    editor = await person("editor");
  const actor = { ...op, collection: "staff" as const };
  const client = async (name: string, ownerID: number | null = op.id) =>
    (
      await crmAction(p, root, {
        action: "createClient",
        operationKey: key(),
        kind: "company",
        displayName: name,
        language: "zh",
        teamID: team.id,
        ownerID,
      })
    ).clientID;
  const a = await client("C3 visible"),
    b = await client("C3 future"),
    c = await client("C3 empty");
  const inquiry = (owner: number) =>
    p.create({
      collection: "inquiries",
      req,
      data: {
        reference: `C3-${key()}`,
        requestKey: key(),
        contentHash: key(),
        name: "Fictional C3 visitor",
        email: "private@example.invalid",
        categories: ["business"],
        city: "Shanghai",
        owner,
        team: team.id,
        status: "processing",
      },
    });
  const visible = await inquiry(op.id),
    hidden = await inquiry(other.id);
  for (const q of [visible, hidden]) {
    const parent = await p.findByID({ collection: "crm-clients", id: a });
    await crmAction(p, root, {
      action: "linkInquiry",
      operationKey: key(),
      clientID: a,
      inquiryID: q.id,
      expectedClientRevision: parent.revision,
      expectedLinkRevision: 0,
      reason: "C3 fictional scope association",
    });
  }
  const own = await p.findByID({ collection: "crm-clients", id: a });
  const add = (context: unknown, dueAt: string, assigneeID: number | null = op.id, user = actor) =>
    executeFollowup(p, user, {
      action: "createFollowup",
      context,
      operationKey: key(),
      title: "Visible item",
      dueAt,
      assigneeID,
    });
  await add({ kind: "client", id: a, revision: own.revision }, "2026-12-01T15:59:59.999Z");
  await add(
    { kind: "inquiry", id: visible.id, updatedAt: visible.updatedAt },
    "2026-12-01T16:00:00.001Z",
  );
  const hiddenTask = await add(
    { kind: "inquiry", id: hidden.id, updatedAt: hidden.updatedAt },
    "2026-11-01T00:00:00Z",
    other.id,
    { ...other, collection: "staff" },
  );
  await add({ kind: "client", id: b, revision: 1 }, "2026-12-04T01:00:00Z");
  const before = await databaseFingerprints(p.db.pool);
  const list = await followupClientList(p, actor, { action: "followupClientList" }, clock);
  assert.equal(list.total, 3);
  const row = list.items.find((x) => x.id === a)!;
  assert.equal(row.followupSummary.pending, 2);
  assert.equal(row.followupSummary.executable, 2);
  assert.equal(row.followupSummary.nextDueAt, "2026-12-01T15:59:59.999Z");
  assert.equal(row.followupSummary.overdue, 1);
  assert.equal(row.followupSummary.dueToday, 1);
  const detail = await followupClientDetail(
    p,
    actor,
    { action: "followupClientDetail", clientID: a, limit: 1, taskLimit: 1 },
    clock,
  );
  assert.equal(detail.asOf, asOf);
  assert.equal(detail.inquiries.asOf, asOf);
  assert.equal(detail.followups.asOf, asOf);
  assert.equal(detail.followups.total, 2);
  assert.equal(detail.followups.items.length, 1);
  assert.equal(detail.inquiries.total, 1);
  assert.deepEqual(await databaseFingerprints(p.db.pool), before);
  await p.update({
    collection: "crm-followups",
    id: hiddenTask.tasks[0].taskID,
    data: { title: "PRIVATE-HIDDEN-CHANGED", dueAt: "2026-10-01T00:00:00Z" },
  });
  await p.update({
    collection: "inquiries",
    id: hidden.id,
    req,
    data: { name: "PRIVATE-HIDDEN-CHANGED" },
  });
  assert.deepEqual(
    await followupClientList(p, actor, { action: "followupClientList" }, clock),
    list,
  );
  assert.deepEqual(
    await followupClientDetail(
      p,
      actor,
      { action: "followupClientDetail", clientID: a, limit: 1, taskLimit: 1 },
      clock,
    ),
    detail,
  );
  assert.ok(!JSON.stringify(detail).includes("PRIVATE-HIDDEN"));
  console.log(
    "PASS C3 composite: sameasOf/readonly, all visible items before earliest/counts, hidden inquiry deep invariance",
  );
  assert.equal(
    (
      await followupClientList(
        p,
        actor,
        { action: "followupClientList", followupState: "pending", page: 2, limit: 1 },
        clock,
      )
    ).total,
    2,
  );
  assert.equal(
    (
      await followupClientList(
        p,
        actor,
        { action: "followupClientList", followupState: "pending", page: 2, limit: 1 },
        clock,
      )
    ).items.length,
    1,
  );
  assert.equal(
    (
      await followupClientList(
        p,
        actor,
        { action: "followupClientList", followupState: "none" },
        clock,
      )
    ).items[0].id,
    c,
  );
  assert.equal(
    (
      await followupClientList(
        p,
        actor,
        { action: "followupClientList", followupState: "overdue" },
        clock,
      )
    ).total,
    1,
  );
  assert.equal(
    (await followupClientList(p, actor, { action: "followupClientList", work: "overdue" }, clock))
      .total,
    0,
  );
  console.log("PASS C3 filters: followup state filters before page/count, legacywork unchanged");
  const d = await client("C3 unassigned", null);
  await add({ kind: "client", id: d, revision: 1 }, "2026-12-10T01:00:00Z", null, root);
  const unassigned = await followupClientDetail(
    p,
    { ...manager, collection: "staff" },
    { action: "followupClientDetail", clientID: d },
    clock,
  );
  assert.equal(unassigned.followupSummary.needsAssignment, 1);
  await crmAction(p, root, {
    action: "archiveClient",
    operationKey: key(),
    clientID: b,
    expectedRevision: 1,
    reason: "C3 suspend parent fixture",
  });
  const archived = await followupClientDetail(
    p,
    actor,
    { action: "followupClientDetail", clientID: b },
    clock,
  );
  assert.equal(archived.followupSummary.suspended, 1);
  assert.equal(archived.followupSummary.nextDueAt, null);
  await p.update({ collection: "crm-clients", id: b, req, data: { status: "active" } });
  const reopened = await followupClientDetail(
    p,
    actor,
    { action: "followupClientDetail", clientID: b },
    clock,
  );
  assert.equal(reopened.followupSummary.needsReview, 1);
  assert.equal(reopened.followupSummary.executable, 0);
  await assert.rejects(
    () =>
      followupClientList(
        p,
        { ...editor, collection: "staff" },
        { action: "followupClientList" },
        clock,
      ),
    { status: 403 },
  );
  await assert.rejects(
    () =>
      followupClientDetail(
        p,
        { ...other, collection: "staff" },
        { action: "followupClientDetail", clientID: a },
        clock,
      ),
    { status: 404 },
  );
  assert.equal(
    (
      await followupClientList(
        p,
        { ...manager, collection: "staff" },
        { action: "followupClientList" },
        clock,
      )
    ).total,
    4,
  );
  const unbound = await inquiry(op.id);
  await add(
    { kind: "inquiry", id: unbound.id, updatedAt: unbound.updatedAt },
    "2026-12-04T01:00:00Z",
  );
  await p.update({ collection: "inquiries", id: unbound.id, req, data: { owner: other.id } });
  await p.db.pool.query("UPDATE inquiries SET coordination_stage=NULL WHERE id=$1", [unbound.id]);
  await assert.rejects(() => followupAssignmentQueue(p, actor, 1, 20), { status: 403 });
  const queue = await followupAssignmentQueue(p, { ...manager, collection: "staff" }, 1, 20);
  assert.ok(queue.items.some((x) => x.kind === "client" && x.id === d));
  assert.ok(
    queue.items.some((x) => x.kind === "inquiry" && x.id === unbound.id),
    "unbound inquiry with null coordination stage remains visible in manager queue",
  );
  assert.ok(queue.items.every((x) => !Object.hasOwn(x, "clientID") && !Object.hasOwn(x, "email")));
  assert.deepEqual(
    await followupAssignmentQueue(p, { ...manager, collection: "staff" }, 2, 1).then(
      (x) => x.items,
    ),
    queue.items.slice(1, 2),
  );
  const managerActor = { ...manager, collection: "staff" as const };
  let taskPage = await followupList(p, managerActor, { kind: "inquiry", id: unbound.id });
  const frozen = toggleFollowupSelection(undefined, taskPage, taskPage.items[0]);
  const assigned = await executeFollowup(p, managerActor, {
    ...captureFollowupAssignment(frozen),
    operationKey: key(),
  });
  assert.equal(assigned.changedCount, 1);
  taskPage = await followupList(p, managerActor, { kind: "inquiry", id: unbound.id });
  const noop = toggleFollowupSelection(undefined, taskPage, taskPage.items[0]);
  const noWrite = await databaseFingerprints(p.db.pool);
  await assert.rejects(
    () =>
      executeFollowup(p, managerActor, { ...captureFollowupAssignment(noop), operationKey: key() }),
    { status: 409 },
  );
  await assert.rejects(
    () =>
      executeFollowup(p, managerActor, {
        ...captureFollowupAssignment(frozen),
        operationKey: key(),
      }),
    { status: 409 },
  );
  assert.deepEqual(await databaseFingerprints(p.db.pool), noWrite);
  console.log(
    "PASS C3 manager queue/selection: unbound nullable-stage scope, operations403, current-owner assignment, stale snapshot/no-op409 zero writes",
  );
  console.log(
    "PASS C3 lifecycle/role: review, assignment, suspension, no auto revival and current scope checks",
  );
} finally {
  await p.destroy();
}
process.exit(0);

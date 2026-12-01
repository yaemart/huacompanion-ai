import { appendIntakeFollowup } from "../../src/server/intake-followups";
import { crmAction } from "../../src/server/crm/service";
import { crmAssignmentsRead } from "../../src/server/crm/assignment-read";
import type { TransferPreview } from "../../src/lib/crm-assignments";
import { readMonthlyPerformance } from "../../src/server/performance/monthly";
import { monthlyPerformanceCsv } from "../../src/lib/staff-monthly-csv";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { changeInquiryStatus } from "../../src/server/inquiry-status";
import { executeFollowup } from "../../src/server/crm/followups";
import { importLegacyFollowups } from "../../src/server/crm/followup-import";
import { readPrimaryFollowup } from "../../src/server/crm/followup-compat";
import { followupTotals } from "../../src/lib/staff-monthly-performance";
import { monthlyFollowups } from "../../src/server/performance/monthly-queries";
import { databaseFingerprints } from "../helpers/database-fingerprints";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
const pool = (p.db as unknown as PostgresAdapter).pool;
const key = () => randomUUID();
// Keep real service/audit clocks; fixture deadlines must remain safely in the future.
const runDate = new Date();
const fixtureMonth = new Date(Date.UTC(runDate.getUTCFullYear(), runDate.getUTCMonth() + 1, 1));
const year = fixtureMonth.getUTCFullYear(),
  month = fixtureMonth.getUTCMonth();
const due = (day: number) => new Date(Date.UTC(year, month, day, 1)).toISOString();
const periodStart = fixtureMonth.toISOString();
const periodEnd = new Date(Date.UTC(year, month + 1, 1)).toISOString();
const previousMonth = new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 7);
const reportMonth = periodStart.slice(0, 7);
const reportNow = Date.UTC(year, month + 1, 10);
assert.ok(Date.parse(due(1)) > Date.now() + 1800000);
assert.ok(Date.parse(due(9)) < Date.parse(periodEnd));
let checks = 0;
const pass = (s: string) => console.log(`PASS C2 compat ${++checks}: ${s}`);
try {
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "C2 compat admin",
      email: `${key()}@example.invalid`,
      password: key(),
      role: "admin",
      active: true,
    },
  });
  const user = { ...admin, collection: "staff" as const },
    req = { user };
  const team = await p.create({ collection: "teams", data: { name: "C2 compat team" } });
  const op = await p.create({
    collection: "staff",
    req,
    data: {
      name: "C2 compat op",
      email: `${key()}@example.invalid`,
      password: key(),
      role: "operations",
      team: team.id,
      active: true,
    },
  });
  const actor = { ...op, collection: "staff" as const };
  const unscoped = await p.create({
    collection: "inquiries",
    req,
    data: {
      reference: `C2-MISSING-${key()}`,
      requestKey: key(),
      contentHash: key(),
      name: "Unscoped fiction",
      email: "missing@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "new",
    },
  });
  const missingTeamBefore = await databaseFingerprints(pool);
  await assert.rejects(
    () =>
      executeFollowup(p, user, {
        action: "schedulePrimaryFollowup",
        operationKey: key(),
        context: { kind: "inquiry", id: unscoped.id, updatedAt: unscoped.updatedAt },
        expectedSlotRevision: 0,
        title: "Cannot bypass source preflight",
        dueAt: due(1),
        assigneeID: null,
      }),
    { status: 409 },
  );
  assert.deepEqual(await databaseFingerprints(pool), missingTeamBefore);
  const scopedSource = await p.update({
    collection: "inquiries",
    id: unscoped.id,
    req,
    data: { team: team.id },
  });
  const foreignTeam = await p.create({
    collection: "teams",
    data: { name: "Corrupt cross team fixture" },
  });
  const foreignClient = await p.create({
    collection: "crm-clients",
    data: {
      reference: `CL-${key()}`,
      kind: "company",
      displayName: "Foreign linked fixture",
      language: "zh",
      team: foreignTeam.id,
      status: "active",
      revision: 1,
    },
  });
  await p.create({
    collection: "crm-inquiry-links",
    data: {
      client: foreignClient.id,
      inquiry: unscoped.id,
      active: true,
      revision: 1,
      linkedBy: admin.id,
      linkedAt: new Date().toISOString(),
      reason: "Existing inconsistent link fixture",
    },
  });
  const crossTeamBefore = await databaseFingerprints(pool);
  await assert.rejects(
    () =>
      executeFollowup(p, user, {
        action: "schedulePrimaryFollowup",
        operationKey: key(),
        context: { kind: "inquiry", id: unscoped.id, updatedAt: scopedSource.updatedAt },
        expectedSlotRevision: 0,
        title: "Cannot bypass cross team check",
        dueAt: due(1),
        assigneeID: null,
      }),
    { status: 409 },
  );
  assert.deepEqual(await databaseFingerprints(pool), crossTeamBefore);

  const q = await p.create({
    collection: "inquiries",
    req,
    data: {
      reference: `C2-COMPAT-${key()}`,
      requestKey: key(),
      contentHash: key(),
      name: "C2 fictional",
      email: "c2@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      owner: op.id,
      team: team.id,
      status: "new",
      nextFollowUp: due(1),
    },
  });
  const account = await p.create({
    collection: "customer-accounts",
    data: { email: `${key()}@example.invalid`, active: true, verifiedAt: new Date().toISOString() },
  });
  await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: account.id,
      inquiry: q.id,
      active: true,
      dedupe: `${account.id}:${q.id}`,
      verifiedBy: admin.id,
      verifiedAt: new Date().toISOString(),
      verificationReason: "C2 fictional legacy authorization",
    },
  });
  const legacyGrants = (await databaseFingerprints(pool)).filter((x) =>
    ["customer_accounts", "customer_inquiry_links"].includes(x.table),
  );
  const historical = async () =>
    Promise.all(
      [previousMonth, reportMonth].map(async (month) => {
        const report = await readMonthlyPerformance(p, actor, { month }, reportNow);
        return { report, csv: monthlyPerformanceCsv([report]) };
      }),
    );
  const historyBeforeImport = await historical();
  await importLegacyFollowups(p, user, {
    action: "importLegacyFollowups",
    operationKey: key(),
    items: [{ inquiryID: q.id, expectedUpdatedAt: q.updatedAt, expectedSlotRevision: 0 }],
  });
  assert.deepEqual(await historical(), historyBeforeImport);
  let primary = await readPrimaryFollowup(p, actor, q.id);
  assert.equal(primary.state, "managed");
  assert.ok(primary.currentTask);
  assert.equal(primary.currentTask.needsReview, true);
  const importedTaskID = primary.currentTask.id;
  const importedEvent = (
    await p.find({
      collection: "crm-followup-events",
      where: {
        and: [{ task: { equals: importedTaskID } }, { action: { equals: "legacy-imported" } }],
      },
      limit: 1,
    })
  ).docs[0];
  assert.equal((importedEvent.details as Record<string, unknown>).legacyOwnerID, op.id);

  const oldInput = (
    await pool.query(
      "SELECT next_follow_up,follow_ups,owner_id,updated_at FROM inquiries WHERE id=$1",
      [q.id],
    )
  ).rows;
  const ctx = { kind: "inquiry" as const, id: q.id, updatedAt: q.updatedAt };
  const command = {
    action: "completeFollowup",
    context: ctx,
    operationKey: key(),
    taskID: primary.currentTask.id,
    expectedRevision: 1,
    expectedSlotRevision: primary.slotRevision,
    body: "Real primary result",
    continuation: {
      kind: "create",
      title: "Next primary",
      description: "",
      dueAt: due(2),
      assigneeID: op.id,
    },
  };
  await assert.rejects(() => executeFollowup(p, actor, command), { status: 409 });
  await executeFollowup(p, actor, {
    action: "confirmLegacyFollowup",
    context: ctx,
    operationKey: key(),
    taskID: primary.currentTask.id,
    expectedRevision: 1,
    expectedSlotRevision: primary.slotRevision,
  });
  assert.deepEqual(
    (
      await pool.query(
        "SELECT next_follow_up,follow_ups,owner_id,updated_at FROM inquiries WHERE id=$1",
        [q.id],
      )
    ).rows,
    oldInput,
  );
  primary = await readPrimaryFollowup(p, actor, q.id);
  assert.ok(primary.currentTask);
  const workflowBefore = (await databaseFingerprints(pool)).filter((x) =>
    x.table.startsWith("workflow_"),
  );
  const done = await executeFollowup(p, actor, {
    ...command,
    expectedRevision: primary.currentTask.revision,
    expectedSlotRevision: primary.slotRevision,
  });
  assert.equal(done.changedCount, 2);
  assert.deepEqual(await databaseFingerprints(pool, workflowBefore), workflowBefore);
  const after = await p.findByID({ collection: "inquiries", id: q.id, depth: 0 });
  assert.equal(after.nextFollowUp, due(2));
  assert.equal((after.followUps as unknown[]).length, 1);
  primary = await readPrimaryFollowup(p, actor, q.id);
  assert.ok(primary.currentTask);
  assert.equal(primary.currentTask.type, "primary");
  assert.equal(primary.generation, 2);
  assert.equal(primary.currentTask.needsReview, false);
  const audits = (
    await pool.query(
      "SELECT id,action,created_at FROM audit_events WHERE entity='inquiries' AND record_id=$1 ORDER BY id DESC LIMIT 2",
      [String(q.id)],
    )
  ).rows.reverse();
  assert.deepEqual(
    audits.map((x) => x.action),
    ["followup-appended", "update"],
  );
  assert.equal(audits[0].created_at.toISOString(), audits[1].created_at.toISOString());
  const events = (await pool.query(monthlyFollowups, [op.id, periodEnd])).rows;
  assert.deepEqual(followupTotals(events, op.id, periodStart, periodEnd), { due: 2, onTime: 1 });
  assert.deepEqual(await databaseFingerprints(pool, legacyGrants), legacyGrants);
  pass(
    "confirmation preserves old input; primary completion appends real result before next due without external workflow",
  );
  await assert.rejects(
    () =>
      p.update({
        collection: "inquiries",
        id: q.id,
        req,
        data: { nextFollowUp: due(4) },
      }),
    { status: 409 },
  );
  const adhoc = await executeFollowup(p, actor, {
    action: "createFollowup",
    context: primary.context,
    operationKey: key(),
    title: "Extra",
    description: "",
    dueAt: due(3),
    assigneeID: op.id,
  });
  const beforeAdhoc = (
    await pool.query("SELECT next_follow_up,follow_ups,updated_at FROM inquiries WHERE id=$1", [
      q.id,
    ])
  ).rows;
  await executeFollowup(p, actor, {
    action: "completeFollowup",
    context: primary.context,
    operationKey: key(),
    taskID: adhoc.tasks[0].taskID,
    expectedRevision: 1,
    body: "Extra item only",
    continuation: { kind: "end", reason: "No continuation for extra item" },
  });
  assert.deepEqual(
    (
      await pool.query("SELECT next_follow_up,follow_ups,updated_at FROM inquiries WHERE id=$1", [
        q.id,
      ])
    ).rows,
    beforeAdhoc,
  );
  pass("raw legacy date update rejected; adhoc completion does not change primary or old metrics");
  const extra = await executeFollowup(p, actor, {
    action: "createFollowup",
    context: primary.context,
    operationKey: key(),
    title: "Independent reference",
    dueAt: due(5),
    assigneeID: op.id,
  });
  const referenceCommand = {
    action: "completeFollowup",
    context: primary.context,
    operationKey: key(),
    taskID: primary.currentTask.id,
    expectedRevision: primary.currentTask.revision,
    expectedSlotRevision: primary.slotRevision,
    body: "Result with extra reference",
    continuation: { kind: "existing", taskID: extra.tasks[0].taskID, expectedRevision: 1 },
  };
  const snapshot = await databaseFingerprints(pool);
  await pool.query(
    "CREATE FUNCTION c2_fail_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'c2 receipt fault'; END $$",
  );
  await pool.query(
    "CREATE TRIGGER c2_receipt_fault BEFORE INSERT ON crm_operations FOR EACH ROW EXECUTE FUNCTION c2_fail_receipt()",
  );
  await assert.rejects(() => executeFollowup(p, actor, referenceCommand));
  assert.deepEqual(await databaseFingerprints(pool), snapshot);
  await pool.query("DROP TRIGGER c2_receipt_fault ON crm_operations");
  await pool.query("DROP FUNCTION c2_fail_receipt()");
  const receipt = await executeFollowup(p, actor, referenceCommand);
  assert.deepEqual(await executeFollowup(p, actor, referenceCommand), receipt);
  primary = await readPrimaryFollowup(p, actor, q.id);
  assert.equal(primary.currentTask, null);
  assert.equal(primary.nextFollowUp, null);
  assert.equal(
    (await p.findByID({ collection: "crm-followups", id: extra.tasks[0].taskID })).type,
    "adhoc",
  );
  assert.equal(primary.legacyFollowUps.length, 2);
  pass(
    "receipt fault rolls back every table; identical retry returns one receipt; adhoc reference clears primary without promotion",
  );
  await executeFollowup(p, actor, {
    action: "schedulePrimaryFollowup",
    context: primary.context,
    operationKey: key(),
    expectedSlotRevision: primary.slotRevision,
    title: "Fresh episode",
    dueAt: due(6),
    assigneeID: op.id,
  });
  primary = await readPrimaryFollowup(p, actor, q.id);
  assert.ok(primary.currentTask);
  const postpone = {
    action: "postponeFollowup",
    context: primary.context,
    operationKey: key(),
    expectedSlotRevision: primary.slotRevision,
    taskID: primary.currentTask.id,
    expectedRevision: primary.currentTask.revision,
    dueAt: due(7),
    reason: "Rearranged",
  };
  const race = await Promise.allSettled([
    executeFollowup(p, actor, postpone),
    executeFollowup(p, actor, { ...postpone, operationKey: key() }),
  ]);
  assert.equal(race.filter((x) => x.status === "fulfilled").length, 1);
  primary = await readPrimaryFollowup(p, actor, q.id);
  assert.equal(primary.nextFollowUp, due(7));
  assert.equal(primary.legacyFollowUps.length, 2);
  assert.ok(primary.currentTask);
  const episodeID = primary.currentTask.id;
  await changeInquiryStatus(p, actor, {
    action: "close",
    id: q.id,
    key: key(),
    updatedAt: primary.context.kind === "inquiry" ? primary.context.updatedAt : "",
    reason: "Suspend",
  });
  primary = await readPrimaryFollowup(p, actor, q.id);
  assert.equal(primary.closed, true);
  assert.equal(primary.currentTask?.needsReview, true);
  await assert.rejects(
    () => executeFollowup(p, actor, { ...postpone, context: primary.context, operationKey: key() }),
    { status: 409 },
  );
  await changeInquiryStatus(p, actor, {
    action: "reopen",
    id: q.id,
    key: key(),
    updatedAt: primary.context.kind === "inquiry" ? primary.context.updatedAt : "",
    reason: "Reopen",
    status: "processing",
    coordinationStage: "received",
  });
  primary = await readPrimaryFollowup(p, actor, q.id);
  assert.ok(primary.currentTask);
  assert.equal(primary.currentTask.id, episodeID);
  assert.equal(primary.currentTask.needsReview, true);
  await executeFollowup(p, actor, {
    action: "confirmFollowupReview",
    context: primary.context,
    operationKey: key(),
    taskID: episodeID,
    expectedRevision: primary.currentTask.revision,
    expectedSlotRevision: primary.slotRevision,
  });
  primary = await readPrimaryFollowup(p, actor, q.id);
  assert.ok(primary.currentTask);
  await executeFollowup(p, actor, {
    action: "cancelFollowup",
    context: primary.context,
    operationKey: key(),
    taskID: episodeID,
    expectedRevision: primary.currentTask.revision,
    expectedSlotRevision: primary.slotRevision,
    reason: "No longer required",
  });
  primary = await readPrimaryFollowup(p, actor, q.id);
  assert.equal(primary.currentTask, null);
  assert.equal(primary.nextFollowUp, null);
  assert.equal(primary.legacyFollowUps.length, 2);
  pass(
    "racing postponements serialize; close/reopen requires review; cancellation clears date without fabricated result",
  );

  const receiver = await p.create({
    collection: "staff",
    req,
    data: {
      name: "C2 transfer receiver",
      email: `${key()}@example.invalid`,
      password: key(),
      role: "operations",
      team: team.id,
      active: true,
    },
  });
  await executeFollowup(p, actor, {
    action: "schedulePrimaryFollowup",
    context: primary.context,
    operationKey: key(),
    expectedSlotRevision: primary.slotRevision,
    title: "Transfer primary",
    dueAt: due(8),
    assigneeID: op.id,
  });
  const client = await crmAction(p, user, {
    action: "createClient",
    operationKey: key(),
    kind: "company",
    displayName: "C2 transfer customer",
    language: "zh",
    teamID: team.id,
    ownerID: op.id,
  });
  await crmAction(p, user, {
    action: "linkInquiry",
    operationKey: key(),
    clientID: client.clientID,
    inquiryID: q.id,
    expectedClientRevision: 1,
    expectedLinkRevision: 0,
    reason: "C2 transfer existing source binding",
  });
  const preview = (await crmAssignmentsRead(p, user, {
    action: "transferPreview",
    clientID: client.clientID,
  })) as TransferPreview;
  const selected = preview.inquiries.find((i) => i.inquiryID === q.id);
  assert.ok(selected);
  await crmAction(p, user, {
    action: "transferAssignments",
    operationKey: key(),
    clientID: client.clientID,
    expectedClientRevision: preview.expectedClientRevision,
    recipientID: receiver.id,
    transferClient: false,
    inquiries: [
      {
        inquiryID: q.id,
        expectedUpdatedAt: selected.expectedUpdatedAt,
        expectedOwnerID: selected.expectedOwnerID,
        expectedCaseRevision: selected.expectedCaseRevision,
      },
    ],
    reason: "C2 explicit same team responsibility transfer",
  });
  await assert.rejects(() => readPrimaryFollowup(p, actor, q.id), { status: 404 });
  const receiving = { ...receiver, collection: "staff" as const };
  primary = await readPrimaryFollowup(p, receiving, q.id);
  assert.ok(primary.currentTask);
  assert.equal(primary.currentTask.assigneeID, op.id);
  assert.equal(primary.currentTask.needsAssignment, true);
  const target = {
    taskID: primary.currentTask.id,
    expectedRevision: primary.currentTask.revision,
    expectedSlotRevision: primary.slotRevision,
  };
  await assert.rejects(
    () =>
      executeFollowup(p, receiving, {
        action: "postponeFollowup",
        operationKey: key(),
        context: primary.context,
        ...target,
        dueAt: due(9),
        reason: "Cannot execute old assignment",
      }),
    { status: 403 },
  );
  const assigned = await executeFollowup(p, user, {
    action: "assignFollowups",
    operationKey: key(),
    context: primary.context,
    assigneeID: receiver.id,
    tasks: [target],
  });
  assert.equal(assigned.changedCount, 1);
  primary = await readPrimaryFollowup(p, receiving, q.id);
  assert.equal(primary.currentTask?.assigneeID, receiver.id);
  assert.equal(primary.legacyFollowUps.length, 2);
  assert.deepEqual(await databaseFingerprints(pool, legacyGrants), legacyGrants);
  pass(
    "actual B2 transfer preserves primary assignment and external grants; old scope revoked, recipient must be explicitly assigned",
  );

  assert.ok(primary.currentTask);
  const collisionKey = key(),
    collisionBody = "Ordinary note cannot count twice";
  await appendIntakeFollowup(p, receiving, {
    kind: "inquiries",
    id: q.id,
    key: collisionKey,
    body: collisionBody,
  });
  const collisionBefore = await databaseFingerprints(pool);
  await assert.rejects(
    () =>
      executeFollowup(p, receiving, {
        action: "completeFollowup",
        operationKey: collisionKey,
        context: primary.context,
        taskID: primary.currentTask!.id,
        expectedRevision: primary.currentTask!.revision,
        expectedSlotRevision: primary.slotRevision,
        body: collisionBody,
        continuation: { kind: "end", reason: "Do not reuse previous note" },
      }),
    { status: 409 },
  );
  assert.deepEqual(await databaseFingerprints(pool), collisionBefore);
  pass("ordinary append UUID cannot silently satisfy a later real primary completion");
  assert.equal(
    (
      (await p.findByID({ collection: "crm-followup-events", id: importedEvent.id }))
        .details as Record<string, unknown>
    ).legacyOwnerID,
    op.id,
  );
} finally {
  await p.destroy();
}
process.exit(0);

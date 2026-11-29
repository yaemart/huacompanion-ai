import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import type { Payload } from "payload";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
export async function primaryFollowupHTTP(
  p: Payload,
  headers: {
    admin: Record<string, string>;
    op: Record<string, string>;
    editor: Record<string, string>;
    manager: Record<string, string>;
  },
  ids: { admin: number; op: number; team: number },
) {
  const base = "http://127.0.0.1:3201";
  const q = await p.create({
    collection: "inquiries",
    req: {
      user: { ...(await p.findByID({ collection: "staff", id: ids.admin })), collection: "staff" },
    },
    data: {
      reference: `C2-HTTP-${randomUUID()}`,
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      name: "C2 HTTP fictional",
      email: "c2-http@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "new",
      team: ids.team,
      owner: ids.op,
    },
  });
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const unowned = await p.create({
    collection: "inquiries",
    req: {
      user: { ...(await p.findByID({ collection: "staff", id: ids.admin })), collection: "staff" },
    },
    data: {
      reference: `C2-UNOWNED-${randomUUID()}`,
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      name: "Manager unassigned fiction",
      email: "manager@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "new",
      team: ids.team,
    },
  });
  const managerRead = await fetch(`${base}/api/crm?action=primaryFollowup&id=${unowned.id}`, {
    headers: headers.manager,
  });
  assert.equal(managerRead.status, 200);
  const managerSnapshot = await managerRead.json();
  assert.equal(managerSnapshot.canImport, false);
  assert.equal(managerSnapshot.canArrangeUnassigned, true);
  const managerSchedule = await fetch(`${base}/api/crm`, {
    method: "POST",
    headers: { ...headers.manager, origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "schedulePrimaryFollowup",
      operationKey: randomUUID(),
      context: managerSnapshot.context,
      expectedSlotRevision: 0,
      title: "Manager unassigned arrangement",
      dueAt: "2026-12-04T01:00:00Z",
      assigneeID: null,
    }),
  });
  assert.equal(managerSchedule.status, 200, await managerSchedule.text());

  const get = (h = headers.op, suffix = "") =>
    fetch(`${base}/api/crm?action=primaryFollowup&id=${q.id}${suffix}`, { headers: h });
  const post = (body: unknown, h = headers.op) =>
    fetch(`${base}/api/crm`, {
      method: "POST",
      headers: { ...h, origin: base, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  assert.equal((await get({})).status, 401);
  assert.equal((await get(headers.editor)).status, 403);
  assert.equal((await get(headers.op, "&id=2")).status, 400);
  const read = await get();
  assert.equal(read.status, 200);
  assert.equal(read.headers.get("cache-control"), "no-store");
  let snapshot = await read.json();
  assert.equal(snapshot.state, "unmapped");
  const command = {
    action: "schedulePrimaryFollowup",
    operationKey: randomUUID(),
    context: snapshot.context,
    expectedSlotRevision: 0,
    title: "C2 primary HTTP",
    dueAt: "2026-12-01T01:00:00.000Z",
    assigneeID: ids.op,
  };
  writeFileSync(".local/crm-a2/drop-next-response", "fixture", { mode: 0o600 });
  await assert.rejects(
    async () => {
      const lost = await post(command);
      assert.equal(lost.status, 200);
      await lost.json();
    },
    (error) => error instanceof TypeError,
  );
  const result = await post(command);
  assert.equal(result.status, 200);
  const receipt = await result.json();
  assert.equal(receipt.changedCount, 1);
  assert.deepEqual(await (await post(command)).json(), receipt);
  snapshot = await (await get()).json();
  assert.equal(snapshot.currentTask.id, receipt.tasks[0].taskID);
  assert.equal(snapshot.nextFollowUp, command.dueAt);
  const native = await fetch(`${base}/api/inquiries/${q.id}`, {
    method: "PATCH",
    headers: { ...headers.op, origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({ nextFollowUp: "2026-12-05T01:00:00.000Z" }),
  });
  assert.equal(native.status, 409);
  const versions = await p.findVersions({
    collection: "inquiries",
    where: { parent: { equals: q.id } },
    sort: "createdAt",
    limit: 100,
  });
  const oldVersion = versions.docs.find((v) => !v.version.nextFollowUp);
  assert.ok(oldVersion);
  const restore = await fetch(`${base}/api/inquiries/versions/${oldVersion.id}`, {
    method: "POST",
    headers: { ...headers.admin, origin: base, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(restore.status, 409, await restore.text());

  await p.create({
    collection: "payload-locked-documents",
    data: {
      document: { relationTo: "inquiries", value: q.id },
      user: { relationTo: "staff", value: ids.admin },
    },
  });
  const before = await databaseFingerprints(pool);
  const postpone = {
    action: "postponeFollowup",
    operationKey: randomUUID(),
    context: snapshot.context,
    taskID: snapshot.currentTask.id,
    expectedRevision: snapshot.currentTask.revision,
    expectedSlotRevision: snapshot.slotRevision,
    dueAt: "2026-12-02T01:00:00.000Z",
    reason: "Requires scheduling review",
  };
  assert.equal((await post(postpone)).status, 423);
  assert.deepEqual(await databaseFingerprints(pool), before);
  await p.delete({
    collection: "payload-locked-documents",
    where: { "document.value": { equals: q.id } },
  });
  assert.equal((await post(postpone)).status, 200);
  snapshot = await (await get()).json();
  assert.equal(snapshot.nextFollowUp, postpone.dueAt);
  assert.equal(snapshot.legacyFollowUps.length, 0);
  console.log(
    "PASS C2 actual HTTP: primary read/auth/duplicates, native date bypass409, response loss original replay, native lock423 rollback and postpone",
  );
}

export async function cutoverMailSessionHTTP(
  p: Payload,
  adminID: number,
  teamID: number,
  ownerID: number,
) {
  const { transactionSession } = await import("../../src/server/db-types");
  const pool = (p.db as unknown as PostgresAdapter).pool,
    base = "http://127.0.0.1:3201";
  const admin = await p.findByID({ collection: "staff", id: adminID });
  for (const action of [
    "schedulePrimaryFollowup",
    "importLegacyFollowups",
    "preflightFollowupImport",
  ]) {
    const password = randomUUID();
    const staff = await p.create({
      collection: "staff",
      req: { user: { ...admin, collection: "staff" } },
      data: {
        name: "Mail-lock session",
        email: `${randomUUID()}@example.invalid`,
        password,
        role: "admin",
        active: true,
      },
    });
    const q = await p.create({
      collection: "inquiries",
      req: { user: { ...admin, collection: "staff" } },
      data: {
        reference: `C2-LOCK-${randomUUID()}`,
        requestKey: randomUUID(),
        contentHash: randomUUID(),
        name: "Mail lock fiction",
        email: "lock@example.invalid",
        categories: ["business"],
        city: "Shanghai",
        status: "processing",
        team: teamID,
        owner: ownerID,
        ...(action === "importLegacyFollowups" ? { nextFollowUp: "2026-12-01T01:00:00Z" } : {}),
      },
    });
    const login = await fetch(`${base}/api/staff/login`, {
      method: "POST",
      headers: { origin: base, "Content-Type": "application/json" },
      body: JSON.stringify({ email: staff.email, password }),
    });
    assert.equal(login.status, 200);
    const token = (await login.json()).token,
      headers = { authorization: `JWT ${token}`, origin: base, "Content-Type": "application/json" };
    const lock = await p.db.beginTransaction();
    assert.ok(lock);
    await transactionSession(p, lock).db.execute("SELECT pg_advisory_xact_lock(726282)");
    const body =
      action === "schedulePrimaryFollowup"
        ? {
            action,
            operationKey: randomUUID(),
            context: { kind: "inquiry", id: q.id, updatedAt: q.updatedAt },
            expectedSlotRevision: 0,
            title: "Waiting primary",
            dueAt: "2026-12-02T01:00:00Z",
            assigneeID: ownerID,
          }
        : {
            action,
            operationKey: randomUUID(),
            items: [{ inquiryID: q.id, expectedUpdatedAt: q.updatedAt, expectedSlotRevision: 0 }],
          };
    const waiting =
      action === "preflightFollowupImport"
        ? fetch(`${base}/api/crm?action=preflightFollowupImport`, { headers })
        : fetch(`${base}/api/crm`, { method: "POST", headers, body: JSON.stringify(body) });
    try {
      const until = Date.now() + 10000;
      while (
        !(
          await pool.query(
            "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=726282 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
          )
        ).rowCount
      ) {
        assert.ok(Date.now() < until, "request waits for actual mail lock");
        await new Promise((r) => setTimeout(r, 10));
      }
      const logout = await fetch(`${base}/api/staff/logout`, { method: "POST", headers });
      assert.equal(logout.status, 200);
      const before = await databaseFingerprints(pool);
      await p.db.commitTransaction(lock);
      const response = await waiting;
      assert.equal(response.status, 401, `${action}: ${await response.text()}`);
      assert.deepEqual(await databaseFingerprints(pool), before);
    } catch (e) {
      if ((p.db as unknown as PostgresAdapter).sessions[lock]) await p.db.rollbackTransaction(lock);
      await waiting;
      throw e;
    }
  }
  console.log(
    "PASS C2 native HTTP logout while waiting mail lock: schedule/import/preflight401 and zero writes",
  );
}

export async function followupUIHTTP(
  p: Payload,
  headers: {
    admin: Record<string, string>;
    op: Record<string, string>;
    manager: Record<string, string>;
    editor: Record<string, string>;
  },
  ids: { admin: number; op: number; team: number; manager: number },
) {
  const { crmAction } = await import("../../src/server/crm/service");
  const { followupPayload, followupTarget, confirmedFollowup } =
    await import("../../src/lib/crm-followup-ui");
  const { captureFollowupAssignment, toggleFollowupSelection } =
    await import("../../src/lib/crm-followup-selection");
  const base = "http://127.0.0.1:3201";
  const user = {
    ...(await p.findByID({ collection: "staff", id: ids.admin })),
    collection: "staff" as const,
  };
  const client = await crmAction(p, user, {
    action: "createClient",
    operationKey: randomUUID(),
    kind: "individual",
    displayName: "C3 HTTP fictional",
    language: "zh",
    teamID: ids.team,
    ownerID: ids.op,
  });
  const get = (query: string, h = headers.op) => fetch(`${base}/api/crm?${query}`, { headers: h });
  const post = (
    command: Record<string, unknown>,
    h = headers.op,
    expectedActorID = h === headers.admin
      ? ids.admin
      : h === headers.manager
        ? ids.manager
        : ids.op,
  ) =>
    fetch(`${base}/api/crm`, {
      method: "POST",
      headers: {
        ...h,
        origin: base,
        "Content-Type": "application/json",
        "X-CRM-Actor-ID": String(expectedActorID),
      },
      body: JSON.stringify(command),
    });
  const list = async (h = headers.op) => {
    const r = await get(`action=followupList&kind=client&id=${client.clientID}`, h);
    assert.equal(r.status, 200);
    return r.json() as Promise<import("../../src/lib/crm-followups").FollowupPage>;
  };
  const send = async (command: Record<string, unknown>, h = headers.op) => {
    const original = { ...command, operationKey: randomUUID() };
    const r = await post(original, h);
    assert.equal(r.status, 200, await r.clone().text());
    const receipt = await r.json();
    assert.equal(confirmedFollowup(receipt, original), true);
    return receipt as import("../../src/lib/crm-followups").FollowupReceipt;
  };
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const before = await databaseFingerprints(pool);
  for (const query of [
    `action=followupClientList`,
    `action=followupClientDetail&clientID=${client.clientID}&taskPage=1&taskLimit=1`,
  ]) {
    const r = await get(query);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    const v = await r.json();
    if (v.followups) {
      assert.equal(v.asOf, v.followups.asOf);
      assert.equal(v.asOf, v.inquiries.asOf);
    }
  }
  assert.equal((await get("action=followupAssignmentQueue")).status, 403);
  assert.equal((await get("action=followupAssignmentQueue", headers.manager)).status, 200);
  assert.equal((await get("action=followupClientList", headers.editor)).status, 403);
  for (const suffix of ["&asOf=2026-11-29", "&taskPage=1&taskPage=2", "&taskLimit=51"])
    assert.equal(
      (await get(`action=followupClientDetail&clientID=${client.clientID}${suffix}`)).status,
      400,
    );
  assert.deepEqual(await databaseFingerprints(pool), before);
  const entry = `/crm-center/followups?kind=client&id=${client.clientID}`;
  assert.equal((await fetch(base + entry, { redirect: "manual" })).status, 307);
  const html = await fetch(base + entry, { headers: headers.op });
  assert.equal(html.status, 200);
  assert.match(await html.text(), /跟进事项/);
  assert.equal((await fetch(base + entry + "&id=2", { headers: headers.op })).status, 404);
  let page = await list();
  const add = () =>
    followupPayload(page.context, undefined, "createFollowup", {
      title: "C3 employee action",
      description: "Fictional only",
      due: "2026-12-03T09:00",
      assigneeID: String(ids.op),
    });
  const created = await send(add());
  page = await list();
  let task = page.items.find((t) => t.id === created.tasks[0].taskID)!;
  assert.equal(task.canExecute, true);
  await send(
    followupPayload(page.context, task, "postponeFollowup", {
      due: "2026-12-04T10:00",
      reason: "虚构员工测试改期的完整原因",
    }),
  );
  page = await list();
  task = page.items.find((t) => t.id === task.id)!;
  await send(
    followupPayload(page.context, task, "appendFollowupNote", {
      body: "Fictional result",
      management: "false",
    }),
  );
  page = await list();
  task = page.items.find((t) => t.id === task.id)!;
  const cannot = followupPayload(page.context, task, "completeFollowup", {
    body: "Forbidden",
    continuation: "end",
    reason: "Manager cannot execute",
  });
  assert.equal(
    (await post({ ...cannot, operationKey: randomUUID() }, headers.manager)).status,
    403,
  );
  const stale = followupPayload(page.context, task, "postponeFollowup", {
    due: "2026-12-04T10:00",
    reason: "保留原版本进行冲突校验测试",
  });
  const completed = await send(
    followupPayload(page.context, task, "completeFollowup", {
      body: "Fictional complete",
      continuation: "create",
      title: "Fictional successor",
      description: "",
      due: "2026-12-05T09:00",
      assigneeID: String(ids.op),
    }),
  );
  assert.equal(completed.changedCount, 2);
  const unchanged = await databaseFingerprints(pool);
  assert.equal((await post({ ...stale, operationKey: randomUUID() })).status, 409);
  assert.deepEqual(await databaseFingerprints(pool), unchanged);
  page = await list();
  task = page.items.find((t) => t.id === task.id)!;
  assert.equal(task.canExecute, false);
  assert.equal(task.canCorrect, true);
  await send(
    followupPayload(page.context, task, "correctFollowup", {
      body: "Append correction",
      reason: "Fictional terminal correction",
      management: "false",
    }),
  );
  page = await list();
  const successor = page.items.find((t) => t.state === "pending")!;
  await send(
    followupPayload(page.context, successor, "cancelFollowup", {
      reason: "Fictional management cancel",
      management: "true",
    }),
    headers.manager,
  );
  // Committed response loss is recovered with the identical key/body and exactly one task.
  page = await list();
  const original = { ...add(), operationKey: randomUUID() };
  writeFileSync(".local/crm-a2/drop-next-response", "C3 fiction", { mode: 0o600 });
  await assert.rejects(async () => {
    const r = await post(original);
    await r.json();
  });
  const beforeSwitch = await databaseFingerprints(pool);
  assert.equal(
    (await post(original, headers.admin, ids.op)).status,
    403,
    "actor switch must not duplicate A command into B namespace",
  );
  assert.deepEqual(await databaseFingerprints(pool), beforeSwitch);
  const recovery = await post(original);
  assert.equal(recovery.status, 200);
  const receipt = await recovery.json();
  assert.equal(confirmedFollowup(receipt, original), true);
  assert.deepEqual(await (await post(original)).json(), receipt);
  const q = await p.create({
    collection: "inquiries",
    req: { user },
    data: {
      reference: `C3-SWITCH-${randomUUID()}`,
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      name: "C3 fictional switch inquiry",
      email: "switch@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "new",
      team: ids.team,
      owner: ids.op,
    },
  });
  const inquiryCommand = {
    ...followupPayload(
      { kind: "inquiry", id: q.id, updatedAt: q.updatedAt },
      undefined,
      "createFollowup",
      {
        title: "Original inquiry actor-bound operation",
        description: "",
        due: "2026-12-07T09:00",
        assigneeID: String(ids.op),
      },
    ),
    operationKey: randomUUID(),
  };
  writeFileSync(".local/crm-a2/drop-next-response", "C3 inquiry actor switch", { mode: 0o600 });
  await assert.rejects(async () => {
    const r = await post(inquiryCommand);
    await r.json();
  });
  const inquiryFingerprint = await databaseFingerprints(pool);
  assert.equal((await post(inquiryCommand, headers.admin, ids.op)).status, 403);
  assert.deepEqual(await databaseFingerprints(pool), inquiryFingerprint);
  assert.equal(confirmedFollowup(await (await post(inquiryCommand)).json(), inquiryCommand), true);
  await send(add());
  const recipient = await p.create({
    collection: "staff",
    req: { user },
    data: {
      name: "C3 fictional recipient",
      email: `${randomUUID()}@example.invalid`,
      password: randomUUID(),
      role: "operations",
      team: ids.team,
      active: true,
    },
  });
  const current = await p.findByID({ collection: "crm-clients", id: client.clientID });
  await crmAction(p, user, {
    action: "transferAssignments",
    operationKey: randomUUID(),
    clientID: client.clientID,
    expectedClientRevision: current.revision,
    recipientID: recipient.id,
    transferClient: true,
    inquiries: [],
    reason: "C3 fictional responsibility transfer",
  });
  assert.equal((await get(`action=followupList&kind=client&id=${client.clientID}`)).status, 404);
  page = await list(headers.manager);
  const pending = page.items.filter((t) => t.state === "pending");
  assert.ok(pending.length >= 2);
  assert.ok(pending.every((t) => t.assigneeID === ids.op && t.needsAssignment));
  const selected = toggleFollowupSelection(undefined, page, pending[0]);
  await send(captureFollowupAssignment(selected), headers.manager);
  page = await list(headers.manager);
  let mixed = toggleFollowupSelection(
    undefined,
    page,
    page.items.find((t) => t.id === pending[0].id)!,
  );
  mixed = toggleFollowupSelection(
    mixed,
    page,
    page.items.find((t) => t.id === pending[1].id)!,
  );
  const mixedReceipt = await send(captureFollowupAssignment(mixed), headers.manager);
  assert.equal(mixedReceipt.changedCount, 1);
  page = await list(headers.manager);
  const noop = toggleFollowupSelection(
    undefined,
    page,
    page.items.find((t) => t.id === pending[0].id)!,
  );
  const noChange = await databaseFingerprints(pool);
  const noopResponse = await post(
    { ...captureFollowupAssignment(noop), operationKey: randomUUID() },
    headers.manager,
  );
  assert.equal(noopResponse.status, 409);
  assert.equal((await noopResponse.json()).error, "所选事项执行人已一致，无需分派");
  assert.deepEqual(await databaseFingerprints(pool), noChange);
  assert.equal(
    (
      await get(
        `action=followupEvents&kind=client&id=${client.clientID}&taskID=${pending[0].id}`,
        headers.manager,
      )
    ).status,
    200,
  );
  assert.ok(followupTarget(page.context, pending[0]).taskID);
  console.log(
    "PASS C3 actual HTTP: composite same-asOf/no writes, role/strict/SSR, employee commands, terminal correction, " +
      "stale409, lost response replay, separate B2 assignment and actual mixed count/no-op409",
  );
}

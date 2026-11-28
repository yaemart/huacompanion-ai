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

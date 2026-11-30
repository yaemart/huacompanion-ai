import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createLocalReq, logoutOperation, type Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { executeGrantWithinTransaction } from "../../src/server/customer/access-command";
import {
  previewImportedRevoke,
  executeImportedRevokeWithinTransaction,
} from "../../src/server/customer/access-imported";
import { readStaffAccess } from "../../src/server/customer/access-staff";
import { importedFixture } from "./customer-imported-cases";
import { databaseFingerprints } from "./database-fingerprints";
function barrier() {
  let enter!: () => void, resume!: () => void;
  const ready = new Promise<void>((r) => (enter = r)),
    gate = new Promise<void>((r) => (resume = r));
  return { enter, resume, ready, gate };
}
export async function importedRaces(p: Payload, admin: Staff, actor: StaffAccessActor) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const wait = async () => {
    const deadline = Date.now() + 10000;
    while (
      !(
        await pool.query(
          "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=726281 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
        )
      ).rowCount
    ) {
      assert.ok(Date.now() < deadline, "expected actual imported-source waiter281");
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  for (const first of ["grant", "revoke"] as const) {
    const f = await importedFixture(p, admin, actor);
    const b = barrier();
    const grant = {
      action: "grant",
      operationKey: randomUUID(),
      expectedActorID: admin.id,
      customerID: f.customer.id,
      target: { kind: "service-case", id: f.serviceCase!.id },
      capability: "view",
      expected: { view: first === "grant" ? 1 : 2, confirm: 0 },
      origin: { kind: "independent" },
      evidence: "Fictional representative after reviewed import",
      reason: "Fictional concurrent independent authorization",
    };
    if (first === "grant") {
      const granting = accessTransaction(p, "write", async (req) => {
        const r = await executeGrantWithinTransaction(p, actor, grant, req);
        b.enter();
        await b.gate;
        return r;
      });
      await b.ready;
      const pending = assert.rejects(
        () =>
          accessTransaction(p, "write", (req) =>
            executeImportedRevokeWithinTransaction(p, actor, f.revoke, req),
          ),
        { status: 409 },
      );
      try {
        await wait();
      } finally {
        b.resume();
      }
      await granting;
      await pending;
      assert.equal(
        (await previewImportedRevoke(p, actor, f.customer.id, f.links[0].id)).changedCount,
        2,
      );
    } else {
      const revoking = accessTransaction(p, "write", async (req) => {
        const r = await executeImportedRevokeWithinTransaction(p, actor, f.revoke, req);
        b.enter();
        await b.gate;
        return r;
      });
      await b.ready;
      const granting = accessTransaction(p, "write", (req) =>
        executeGrantWithinTransaction(p, actor, grant, req),
      );
      try {
        await wait();
      } finally {
        b.resume();
      }
      const original = await revoking;
      await granting;
      const before = await databaseFingerprints(pool);
      const replay = await accessTransaction(p, "write", (req) =>
        executeImportedRevokeWithinTransaction(p, actor, f.revoke, req),
      );
      assert.deepEqual(
        replay,
        original.map((r) => ({ ...r, replayed: true })),
      );
      assert.deepEqual(await databaseFingerprints(pool), before);
      const current = await readStaffAccess(
        p,
        actor,
        f.customer.id,
        { kind: "service-case", id: f.serviceCase!.id },
        { page: 1, limit: 25 },
      );
      assert.equal(current.docs.filter((s) => s.kind === "independent" && !s.revokedAt).length, 1);
    }
  }
  for (const same of [true, false]) {
    const f = await importedFixture(p, admin, actor),
      b = barrier();
    const first = accessTransaction(p, "write", async (req) => {
      const result = await executeImportedRevokeWithinTransaction(p, actor, f.revoke, req);
      b.enter();
      await b.gate;
      return result;
    });
    await b.ready;
    const command = same ? f.revoke : { ...f.revoke, operationKey: randomUUID() };
    const queued = accessTransaction(p, "write", (req) =>
      executeImportedRevokeWithinTransaction(p, actor, command, req),
    ).then(
      (value) => ({ value, error: null }),
      (error: unknown) => ({ value: null, error }),
    );
    try {
      await wait();
    } finally {
      b.resume();
    }
    const result = await first,
      second = await queued;
    if (same)
      assert.deepEqual(
        second.value,
        result.map((r) => ({ ...r, replayed: true })),
      );
    else assert.equal((second.error as { status: number }).status, 409);
  }
  for (const action of ["preview", "list", "revoke"] as const) {
    const password = randomUUID();
    const staff = await p.create({
      collection: "staff",
      context: { allowLocalStaffSetup: true },
      data: {
        name: "Fictional departing D2b",
        email: randomUUID() + "@example.invalid",
        password,
        role: "admin",
        active: true,
      },
    });
    const login = await p.login({ collection: "staff", data: { email: staff.email, password } });
    const identity = {
      id: staff.id,
      headers: new Headers({ authorization: "JWT " + login.token }),
    };
    const f = await importedFixture(p, staff, identity);
    const hold = await pool.connect();
    try {
      await hold.query("SELECT pg_advisory_lock(726281)");
      const pending = assert.rejects(
        () =>
          action === "preview"
            ? previewImportedRevoke(p, identity, f.customer.id, f.links[0].id)
            : action === "list"
              ? readStaffAccess(
                  p,
                  identity,
                  f.customer.id,
                  { kind: "inquiry", id: f.inquiry.id },
                  { page: 1, limit: 25 },
                )
              : accessTransaction(p, "write", (req) =>
                  executeImportedRevokeWithinTransaction(p, identity, f.revoke, req),
                ),
        { status: 401 },
      );
      await wait();
      const user = (await p.auth({ headers: identity.headers })).user;
      assert.ok(user);
      await logoutOperation({
        collection: p.collections.staff,
        req: await createLocalReq({ user }, p),
      });
      const before = await databaseFingerprints(pool);
      await hold.query("SELECT pg_advisory_unlock_all()");
      await pending;
      assert.deepEqual(await databaseFingerprints(pool), before);
    } finally {
      await hold.query("SELECT pg_advisory_unlock_all()");
      hold.release();
    }
  }
  console.log(
    "PASS D2b actual PG grant/revoke both orders, regrant old-key zero writes and native logout while preview/list/revoke wait281",
  );
}

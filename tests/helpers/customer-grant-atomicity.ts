import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createLocalReq, logoutOperation, type Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Staff, CustomerAccount, ServiceCase } from "../../payload-types";
import type { GrantCommand, GrantExpected, StaffAccessActor } from "../../src/lib/customer-access";
import { canonicalAccessBody } from "../../src/lib/customer-access";
import { executeGrantWithinTransaction } from "../../src/server/customer/access-command";
import { readAccessReceipt } from "../../src/server/customer/access-receipt";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { databaseFingerprints } from "./database-fingerprints";

export async function testGrantAtomicity(
  p: Payload,
  fixture: {
    admin: Staff;
    staffPassword: string;
    c: CustomerAccount;
    sc: ServiceCase;
    actor: StaffAccessActor;
    revisions: GrantExpected;
  },
): Promise<void> {
  const { admin, staffPassword, c, sc, actor, revisions } = fixture;
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const command: GrantCommand = {
    operationKey: randomUUID(),
    expectedActorID: admin.id,
    customerID: c.id,
    target: { kind: "service-case", id: sc.id },
    expected: revisions,
    reason: "fictional atomic test",
    evidence: "fictional atomic test",
    action: "grant",
    capability: "view",
    origin: { kind: "independent" },
  };
  const run = (data: GrantCommand, payload = p, identity = actor) =>
    accessTransaction(p, "write", (req) =>
      executeGrantWithinTransaction(payload, identity, data, req),
    );
  // Fail at each final write after the grant/source changes have already happened.
  for (const collection of ["audit-events", "customer-access-receipts"]) {
    const before = await databaseFingerprints(pool);
    const faulty = new Proxy(p, {
      get(target, key) {
        if (key === "create")
          return (args: Parameters<Payload["create"]>[0]) => {
            if (args.collection === collection) throw Error(`fixture ${collection} unavailable`);
            return p.create(args);
          };
        return Reflect.get(target, key);
      },
    });
    await assert.rejects(
      () => run(command, faulty),
      new RegExp(`fixture ${collection} unavailable`),
    );
    assert.deepEqual(await databaseFingerprints(pool), before);
  }
  const results = await Promise.all([run(command), run(command)]);
  assert.deepEqual(results.map((r) => r.replayed).sort(), [false, true]);
  assert.deepEqual(results[0].revisions, results[1].revisions);
  assert.equal(results[0].changedCount, 1);
  const beforeEpoch = await databaseFingerprints(pool);
  const changedSecret = new Proxy(p, {
    get(target, key) {
      return key === "secret" ? "fictional rotated signing secret" : Reflect.get(target, key);
    },
  });
  await assert.rejects(
    () =>
      accessTransaction(p, "read", (req) =>
        readAccessReceipt(
          changedSecret,
          { kind: "staff", id: admin.id },
          command.operationKey,
          canonicalAccessBody(command),
          req,
        ),
      ),
    { status: 409 },
  );
  assert.deepEqual(await databaseFingerprints(pool), beforeEpoch);

  const waitFor = async (lock: number) => {
    const deadline = Date.now() + 10000;
    while (
      !(
        await pool.query(
          "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=$1 " +
            "AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
          [lock],
        )
      ).rowCount
    ) {
      assert.ok(Date.now() < deadline, `expected real waiter for ${lock}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  // Hold the real access transaction while disabling the account; the queued grant must see it.
  let pending!: Promise<unknown>;
  let baseline!: Awaited<ReturnType<typeof databaseFingerprints>>;
  await accessTransaction(p, "write", async (req) => {
    pending = assert.rejects(() => run(command), { status: 404 });
    await waitFor(726281);
    await p.update({ collection: "customer-accounts", id: c.id, data: { active: false }, req });
  });
  await pending;
  baseline = await databaseFingerprints(pool);
  await assert.rejects(() => run(command), { status: 404 });
  assert.deepEqual(await databaseFingerprints(pool), baseline);
  await p.update({ collection: "customer-accounts", id: c.id, data: { active: true } });

  // Logout commits while the original request is blocked before its final identity check.
  const fence = await pool.connect();
  try {
    await fence.query("SELECT pg_advisory_lock(726281)");
    pending = assert.rejects(() => run(command), { status: 401 });
    await waitFor(726281);
    const user = (await p.auth({ headers: actor.headers })).user;
    assert.ok(user);
    await logoutOperation({
      collection: p.collections.staff,
      req: await createLocalReq({ user }, p),
    });
    baseline = await databaseFingerprints(pool);
    await fence.query("SELECT pg_advisory_unlock(726281)");
    await pending;
    assert.deepEqual(await databaseFingerprints(pool), baseline);
  } finally {
    await fence.query("SELECT pg_advisory_unlock_all()");
    fence.release();
  }
  // A new login does not make a revoked old session eligible for replay.
  const login = await p.login({
    collection: "staff",
    data: { email: admin.email, password: staffPassword },
  });
  const fresh = { id: admin.id, headers: new Headers({ authorization: `JWT ${login.token}` }) };
  baseline = await databaseFingerprints(pool);
  await assert.rejects(() => run(command), { status: 401 });
  assert.deepEqual(await databaseFingerprints(pool), baseline);
  assert.equal((await run(command, p, fresh)).replayed, true);
  console.log(
    "PASS grant atomicity: audit/receipt rollback, concurrent retry, key rotation, account disable and native logout",
  );
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createLocalReq, logoutOperation, type Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import { executeCutoverWithinTransaction } from "../../src/server/customer/access-cutover";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { supportTransaction } from "../../src/server/support/service";
import { databaseFingerprints } from "./database-fingerprints";
import { cutoverFixture } from "./customer-cutover-fixture";

export async function testCutoverRaces(
  p: Payload,
  admin: Staff,
  actor: StaffAccessActor,
): Promise<void> {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const run = (raw: unknown, payload = p, identity = actor) =>
    accessTransaction(payload, "cutover", (req) =>
      executeCutoverWithinTransaction(payload, identity, raw, req),
    );
  const wait = async (lock: number) => {
    const deadline = Date.now() + 10000;
    while (
      !(
        await pool.query(
          "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=$1 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
          [lock],
        )
      ).rowCount
    ) {
      assert.ok(Date.now() < deadline, `expected actual PostgreSQL waiter ${lock}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  for (const drift of [
    "new-case",
    "revoke-link",
    "new-link",
    "account",
    "case",
    "conversation",
    "inactive-account",
    "unverified-account",
  ]) {
    const f = await cutoverFixture(p, admin, actor, drift !== "new-case");
    if (drift === "new-case")
      await p.create({
        collection: "service-cases",
        data: {
          inquiry: f.inquiry.id,
          title: "Fictional post-preview case",
          stage: "received",
          revision: 1,
        },
      });
    if (drift === "revoke-link")
      await p.update({
        collection: "customer-inquiry-links",
        id: f.links[0].id,
        data: {
          active: false,
          revokedBy: admin.id,
          revokedAt: new Date().toISOString(),
          revocationReason: "Fictional source revocation",
        },
      });
    if (drift === "new-link")
      await p.create({
        collection: "customer-inquiry-links",
        data: {
          customer: f.customer.id,
          inquiry: f.inquiry.id,
          verifiedBy: admin.id,
          verificationReason: "Fictional newly verified source",
          verifiedAt: new Date().toISOString(),
          active: true,
          dedupe: randomUUID(),
        },
      });
    if (drift === "account")
      await pool.query(
        "UPDATE customer_accounts SET verified_at=verified_at+interval '1 second' WHERE id=$1",
        [f.customer.id],
      );
    if (drift === "case")
      await pool.query(
        "UPDATE service_cases SET updated_at=updated_at+interval '1 second' WHERE id=$1",
        [f.serviceCase!.id],
      );
    if (drift === "conversation")
      await supportTransaction(p, (req) =>
        p.update({
          collection: "support-conversations",
          id: f.conversation.id,
          req,
          data: { inquiryLinks: [{ reference: f.inquiry.reference }] },
        }),
      );
    if (drift === "inactive-account")
      await p.update({
        collection: "customer-accounts",
        id: f.customer.id,
        data: { active: false },
      });
    if (drift === "unverified-account")
      await p.update({
        collection: "customer-accounts",
        id: f.customer.id,
        data: { verifiedAt: null },
      });
    const before = await databaseFingerprints(pool);
    await assert.rejects(() => run(f.command), { status: 409 });
    assert.deepEqual(await databaseFingerprints(pool), before);
  }
  const same = await cutoverFixture(p, admin, actor);
  const sameResults = await Promise.all([run(same.command), run(same.command)]);
  assert.deepEqual(sameResults.map((r) => r.replayed).sort(), [false, true]);
  assert.equal(sameResults[0].cutoverID, sameResults[1].cutoverID);
  const different = await cutoverFixture(p, admin, actor);
  const settled = await Promise.allSettled([
    run(different.command),
    run({ ...different.command, operationKey: randomUUID() }),
  ]);
  assert.equal(settled.filter((r) => r.status === "fulfilled").length, 1);
  assert.ok(settled.some((r) => r.status === "rejected" && r.reason.status === 409));
  const lost = await cutoverFixture(p, admin, actor);
  const db = new Proxy(p.db, {
    get(target, key) {
      if (key === "commitTransaction")
        return async (id: Parameters<typeof p.db.commitTransaction>[0]) => {
          await p.db.commitTransaction(id);
          throw Error("fictional committed response lost");
        };
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const faulty = new Proxy(p, {
    get(target, key) {
      if (key === "db") return db;
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  await assert.rejects(() => run(lost.command, faulty), /fictional committed response lost/);
  const beforeChild = await databaseFingerprints(pool);
  const directory = await mkdtemp(join(tmpdir(), "hua-cutover-replay-"));
  try {
    const file = join(directory, "fictional.json");
    await writeFile(
      file,
      JSON.stringify({
        id: admin.id,
        token: actor.headers.get("authorization")!.slice(4),
        command: lost.command,
      }),
      { mode: 0o600, flag: "wx" },
    );
    const child = await promisify(execFile)(
      process.execPath,
      ["--import", "tsx", "tests/helpers/customer-cutover-replay-child.ts", file],
      { cwd: process.cwd(), env: process.env, timeout: 60000, maxBuffer: 1048576 },
    );
    const line = child.stdout.split("\n").find((line) => line.startsWith("REPLAY_CHILD_RESULT:"));
    assert.ok(line);
    assert.equal(JSON.parse(line.slice("REPLAY_CHILD_RESULT:".length)).replayed, true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  assert.deepEqual(await databaseFingerprints(pool), beforeChild);
  const support = await cutoverFixture(p, admin, actor);
  let pending: Promise<unknown>;
  await supportTransaction(p, async (req) => {
    pending = assert.rejects(() => run(support.command), { status: 409 });
    await wait(726280);
    await p.update({
      collection: "support-conversations",
      id: support.conversation.id,
      req,
      data: {
        inquiryLinks: [{ reference: support.inquiry.reference, key: "changed-under-support-lock" }],
      },
    });
  });
  await pending!;
  const inactive = await cutoverFixture(p, admin, actor);
  await accessTransaction(p, "cutover", async (req) => {
    pending = assert.rejects(() => run(inactive.command), { status: 409 });
    await wait(726280);
    await p.update({
      collection: "customer-accounts",
      id: inactive.customer.id,
      req,
      data: { active: false },
    });
  });
  await pending!;
  const approved = await cutoverFixture(p, admin, actor);
  let reached!: () => void, release!: () => void;
  const read = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const resume = new Promise<void>((resolve) => {
    release = resolve;
  });
  const paused = new Proxy(p, {
    get(target, key) {
      if (key === "create")
        return (async (args: Parameters<Payload["create"]>[0]) => {
          if (args.collection === "audit-events") {
            reached();
            await resume;
          }
          return p.create(args);
        }) as Payload["create"];
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const applying = run(approved.command, paused);
  await Promise.race([
    read,
    applying.then(() => {
      throw Error("approval barrier not reached");
    }),
  ]);
  const writer = supportTransaction(p, (req) =>
    p.update({
      collection: "support-conversations",
      id: approved.conversation.id,
      req,
      data: { inquiryLinks: [{ reference: approved.inquiry.reference, key: "after-approval" }] },
    }),
  );
  try {
    await wait(726280);
  } finally {
    release();
  }
  assert.equal((await applying).replayed, false);
  await writer;
  assert.equal((await run(approved.command)).replayed, true);
  const password2 = randomUUID();
  const removable = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional departing admin",
      email: `${randomUUID()}@example.invalid`,
      password: password2,
      role: "admin",
      active: true,
    },
  });
  const login = await p.login({
    collection: "staff",
    data: { email: removable.email, password: password2 },
  });
  const departing = {
    id: removable.id,
    headers: new Headers({ authorization: `JWT ${login.token}` }),
  };
  const loss = await cutoverFixture(p, removable, departing);
  await run(loss.command, p, departing);
  await p.update({
    collection: "staff",
    id: removable.id,
    req: { user: { ...admin, collection: "staff" } },
    data: { role: "operations" },
  });
  const beforeLoss = await databaseFingerprints(pool);
  await assert.rejects(() => run(loss.command, p, departing), { status: 401 });
  assert.deepEqual(await databaseFingerprints(pool), beforeLoss);
  const ordinary = await p.login({
    collection: "staff",
    data: { email: removable.email, password: password2 },
  });
  const identity = {
    id: removable.id,
    headers: new Headers({ authorization: `JWT ${ordinary.token}` }),
  };
  const beforeRole = await databaseFingerprints(pool);
  await assert.rejects(() => run(loss.command, p, identity), { status: 403 });
  assert.deepEqual(await databaseFingerprints(pool), beforeRole);
  const exit = await cutoverFixture(p, admin, actor);
  const fence = await pool.connect();
  try {
    await fence.query("SELECT pg_advisory_lock(726281)");
    const pending = assert.rejects(() => run(exit.command), { status: 401 });
    await wait(726281);
    const user = (await p.auth({ headers: actor.headers })).user;
    assert.ok(user);
    await logoutOperation({
      collection: p.collections.staff,
      req: await createLocalReq({ user }, p),
    });
    const before = await databaseFingerprints(pool);
    await fence.query("SELECT pg_advisory_unlock_all()");
    await pending;
    assert.deepEqual(await databaseFingerprints(pool), before);
  } finally {
    await fence.query("SELECT pg_advisory_unlock_all()");
    fence.release();
  }
  console.log(
    "PASS B2 races: all baseline drift, same/different keys, real child commit recovery, support-first locking, disable/lost role/native logout and approved-first completion",
  );
}

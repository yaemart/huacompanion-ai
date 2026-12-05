import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  createLocalReq,
  logoutOperation,
  type Payload,
  type CollectionBeforeChangeHook,
} from "payload";
import type pg from "pg";
import type { Staff } from "../../payload-types";
import { catalogVersionCommand as command } from "../../src/server/catalog/pricing";
import { authenticateCrm } from "../../src/server/crm/access";
import { transactionSession } from "../../src/server/db-types";
import { versionIntent } from "./version-command-fixtures";
import { databaseFingerprints } from "./database-fingerprints";
import { waitForWorkerCondition } from "./worker-result-barrier";
export async function versionCommandRaces(
  p: Payload,
  db: pg.Client,
  admin: Staff,
  manager: Staff,
  teamID: number,
  foreignID: number,
  password: string,
) {
  const actor = { ...manager, collection: "staff" as const };
  const fresh = () => {
    const body = versionIntent("price", teamID, manager.id);
    body.command.operationKey = randomUUID();
    return body;
  };
  const status = (v: unknown) =>
    v && typeof v === "object" && "status" in v ? v.status : undefined;
  const queued = versionCommandQueue(p, db);
  const waitLock = (lock: number) =>
    waitForWorkerCondition(
      async () =>
        !!(
          await db.query(
            "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=0 AND objid=$1 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
            [lock],
          )
        ).rowCount,
      `catalog actual lock wait ${lock}`,
      undefined,
      10000,
    );

  for (const change of [{ role: "operations" as const }, { active: false }, { team: foreignID }]) {
    const before = await databaseFingerprints(db);
    const outcome = await queued(
      "staff",
      (args) => args.originalDoc?.id === manager.id,
      () => p.update({ collection: "staff", id: manager.id, user: admin, data: change }),
      () => command(p, actor, fresh()),
      726281,
    );
    assert.ok("value" in outcome.writer && "error" in outcome.follower);
    assert.equal(status(outcome.follower.error), "team" in change ? 404 : 403);
    const selected = before.filter((r) =>
      ["catalog_price_versions", "catalog_cost_versions", "catalog_version_events"].includes(
        r.table,
      ),
    );
    assert.deepEqual(await databaseFingerprints(db, selected), selected);
    await p.update({
      collection: "staff",
      id: manager.id,
      user: admin,
      data: { role: "manager", active: true, team: teamID },
    });
    const body = fresh();
    const reverse = await queued(
      "audit-events",
      (args) => args.data.action === "catalog:create-draft",
      () => command(p, actor, body),
      () => p.update({ collection: "staff", id: manager.id, user: admin, data: change }),
      726281,
    );
    assert.ok("value" in reverse.writer && "value" in reverse.follower);
    await assert.rejects(
      () => command(p, actor, body),
      (e) => status(e) === ("team" in change ? 404 : 403),
    );
    await p.update({
      collection: "staff",
      id: manager.id,
      user: admin,
      data: { role: "manager", active: true, team: teamID },
    });
  }
  const multi = await p.create({
    collection: "staff",
    user: admin,
    data: {
      name: "Fictional extra-role manager",
      email: `${randomUUID()}@example.invalid`,
      password,
      role: "editor",
      additionalRoles: ["manager"],
      active: true,
      team: teamID,
    },
  });
  const multiActor = { ...multi, collection: "staff" as const },
    multiBody = { ...fresh(), expectedActorID: multi.id };
  await command(p, multiActor, multiBody);
  await p.update({ collection: "staff", id: multi.id, user: admin, data: { additionalRoles: [] } });
  const afterRole = await databaseFingerprints(db);
  await assert.rejects(
    () => command(p, multiActor, multiBody),
    (e) => status(e) === 403,
  );
  assert.deepEqual(await databaseFingerprints(db), afterRole);
  const login = await p.login({ collection: "staff", data: { email: manager.email, password } });
  const headers = new Headers({ authorization: `JWT ${login.token}` }),
    native = await authenticateCrm(p, headers);
  const user = (await p.auth({ headers })).user;
  assert.ok(user);
  const tx = await p.db.beginTransaction();
  assert.ok(tx);
  await transactionSession(p, tx).db.execute("SELECT pg_advisory_xact_lock(726272)");
  const pending = command(p, native, fresh()).then(
    (value) => ({ value }),
    (error) => ({ error }),
  );
  try {
    await waitLock(726272);
    await logoutOperation({
      collection: p.collections.staff,
      req: await createLocalReq({ user, req: { transactionID: tx } }, p),
    });
    await p.db.commitTransaction(tx);
  } catch (error) {
    await p.db.rollbackTransaction(tx);
    throw error;
  }
  const loggedOut = await pending;
  assert.ok("error" in loggedOut);
  assert.equal(status(loggedOut.error), 401);
  const second = await p.login({ collection: "staff", data: { email: manager.email, password } });
  const secondHeaders = new Headers({ authorization: `JWT ${second.token}` }),
    secondActor = await authenticateCrm(p, secondHeaders);
  const secondUser = (await p.auth({ headers: secondHeaders })).user;
  assert.ok(secondUser);
  const body = fresh();
  const reverse = await queued(
    "audit-events",
    (args) => args.data.action === "catalog:create-draft",
    () => command(p, secondActor, body),
    async () =>
      logoutOperation({
        collection: p.collections.staff,
        req: await createLocalReq({ user: secondUser }, p),
      }),
    726272,
  );
  assert.ok("value" in reverse.writer && "value" in reverse.follower);
  await assert.rejects(
    () => command(p, secondActor, body),
    (e) => status(e) === 401,
  );
  const third = await p.login({ collection: "staff", data: { email: manager.email, password } });
  assert.equal(
    (
      await command(
        p,
        await authenticateCrm(p, new Headers({ authorization: `JWT ${third.token}` })),
        body,
      )
    ).replayed,
    true,
  );
  const adminLogin = await p.login({ collection: "staff", data: { email: admin.email, password } });
  const switched = await authenticateCrm(
    p,
    new Headers({ authorization: `JWT ${adminLogin.token}` }),
  );
  const beforeSwitch = await databaseFingerprints(db);
  await assert.rejects(
    () => command(p, switched, body),
    (e) => status(e) === 403,
  );
  assert.deepEqual(await databaseFingerprints(db), beforeSwitch);
  console.log(
    "PASS catalog actual PG role/active/team and native logout lock waits both orders, extra-role revocation and native account switch",
  );
}

export function versionCommandQueue(p: Payload, db: pg.Client) {
  const waitLock = (lock: number) =>
    waitForWorkerCondition(
      async () =>
        !!(
          await db.query(
            "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=0 AND objid=$1 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
            [lock],
          )
        ).rowCount,
      `catalog actual lock wait ${lock}`,
      undefined,
      10000,
    );
  return async (
    collection: "staff" | "audit-events",
    predicate: (args: Parameters<CollectionBeforeChangeHook>[0]) => boolean,
    writer: () => Promise<unknown>,
    follower: () => Promise<unknown>,
    lock: number,
  ) => {
    let release!: () => void,
      held = false;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hooks = p.collections[collection].config.hooks,
      original = hooks.beforeChange;
    const hook: CollectionBeforeChangeHook = async (args) => {
      if (predicate(args)) {
        held = true;
        await gate;
      }
      return args.data;
    };
    hooks.beforeChange = [...(original ?? []), hook];
    const writing = writer().then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
    let waiting: Promise<{ value: unknown } | { error: unknown }> | undefined;
    try {
      await waitForWorkerCondition(async () => held, "catalog writer reached", undefined, 10000);
      waiting = follower().then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
      await waitLock(lock);
      release();
      return { writer: await writing, follower: await waiting };
    } finally {
      release();
      await writing;
      await waiting;
      hooks.beforeChange = original;
    }
  };
}

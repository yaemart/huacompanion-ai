import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  createLocalReq,
  logoutOperation,
  type CollectionBeforeChangeHook,
  type Payload,
} from "payload";
import type pg from "pg";
import type { Staff } from "../../payload-types";
import { providerCapabilityCommand as command } from "../../src/server/catalog/capabilities";
import { authenticateCrm } from "../../src/server/crm/access";
import { transactionSession } from "../../src/server/db-types";
import { reviewProvider } from "../../src/server/provider-review";
import { draftFixture } from "./capability-command-fixtures";
import { databaseFingerprints } from "./database-fingerprints";
import { waitForWorkerCondition } from "./worker-result-barrier";

export async function capabilityRaces(
  p: Payload,
  db: pg.Client,
  admin: Staff,
  manager: Staff,
  owner: Staff,
  teamID: number,
  foreignID: number,
  password: string,
) {
  const actor = { ...manager, collection: "staff" as const };
  const draft = {
    ...draftFixture(),
    staff: owner.id,
    owner: owner.id,
    backup: null,
    validFrom: new Date(Date.now() - 3600000).toISOString(),
    validUntil: new Date(Date.now() + 30 * 86400000).toISOString(),
    reviewDueAt: new Date(Date.now() + 7 * 86400000).toISOString(),
  };
  const create = () => ({
    action: "create",
    operationKey: randomUUID(),
    expectedActorID: manager.id,
    expectedRevision: 0,
    teamID,
    reason: "Fictional race",
    draft,
  });
  const waitLock = (lock: number) =>
    waitForWorkerCondition(
      async () =>
        !!(
          await db.query(
            "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=0 AND objid=$1 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
            [lock],
          )
        ).rowCount,
      `actual capability lock wait ${lock}`,
      undefined,
      10000,
    );
  const status = (value: unknown) =>
    value && typeof value === "object" && "status" in value ? value.status : undefined;
  const queued = async (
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
    const hooks = p.collections[collection].config.hooks;
    const original = hooks.beforeChange;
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
      await waitForWorkerCondition(
        async () => held,
        "actual writer hook reached",
        undefined,
        10000,
      );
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
  for (const change of [{ role: "operations" as const }, { active: false }, { team: foreignID }]) {
    const original = create();
    const before = await databaseFingerprints(db);
    const result = await queued(
      "staff",
      (args) => args.originalDoc?.id === manager.id,
      () => p.update({ collection: "staff", id: manager.id, user: admin, data: change }),
      () => command(p, actor, original),
      726281,
    );
    assert.ok("value" in result.writer);
    assert.ok("error" in result.follower);
    assert.equal(status(result.follower.error), "team" in change ? 404 : 403);
    const selected = before.filter((row) =>
      ["provider_capabilities", "capability_operations"].includes(row.table),
    );
    assert.deepEqual(await databaseFingerprints(db, selected), selected);
    await p.update({
      collection: "staff",
      id: manager.id,
      user: admin,
      data: { role: "manager", active: true, team: teamID },
    });
  }
  const initial = await command(p, actor, create());
  const multi = await p.create({
    collection: "staff",
    user: admin,
    data: {
      name: "Fictional additional manager",
      email: `${randomUUID()}@example.invalid`,
      password,
      role: "editor",
      additionalRoles: ["manager"],
      team: teamID,
      active: true,
    },
  });
  const multiActor = { ...multi, collection: "staff" as const };
  const multiIntent = { ...create(), expectedActorID: multi.id };
  assert.equal((await command(p, multiActor, multiIntent)).revision, 1);
  await p.update({ collection: "staff", id: multi.id, user: admin, data: { additionalRoles: [] } });
  await assert.rejects(
    () => command(p, multiActor, multiIntent),
    (error) => status(error) === 403,
  );
  const verify = () => ({
    action: "verify",
    operationKey: randomUUID(),
    expectedActorID: manager.id,
    teamID,
    expectedRevision: 1,
    id: initial.id,
    reason: "Fictional current resource review",
  });
  for (const change of [{ active: false }, { team: foreignID }]) {
    const result = await queued(
      "staff",
      (args) => args.originalDoc?.id === owner.id,
      () => p.update({ collection: "staff", id: owner.id, user: admin, data: change }),
      () => command(p, actor, verify()),
      726281,
    );
    assert.ok("value" in result.writer);
    assert.ok("error" in result.follower);
    assert.equal(status(result.follower.error), "team" in change ? 404 : 409);
    assert.equal(
      (await p.findByID({ collection: "provider-capabilities", id: initial.id, depth: 0 }))
        .revision,
      1,
    );
    await p.update({
      collection: "staff",
      id: owner.id,
      user: admin,
      data: { active: true, team: teamID },
    });
  }
  const submitted = create();
  const result = await queued(
    "audit-events",
    (args) =>
      args.data.entity === "provider-capabilities" && args.data.action === "capability:create",
    () => command(p, actor, submitted),
    () =>
      p.update({ collection: "staff", id: manager.id, user: admin, data: { role: "operations" } }),
    726281,
  );
  assert.ok("value" in result.writer && "value" in result.follower);
  await assert.rejects(
    () => command(p, actor, submitted),
    (error) => status(error) === 403,
  );
  await p.update({ collection: "staff", id: manager.id, user: admin, data: { role: "manager" } });

  const login = await p.login({ collection: "staff", data: { email: manager.email, password } });
  const headers = new Headers({ authorization: `JWT ${login.token}` });
  const native = await authenticateCrm(p, headers);
  const user = (await p.auth({ headers })).user;
  assert.ok(user);
  const transactionID = await p.db.beginTransaction();
  assert.ok(transactionID);
  await transactionSession(p, transactionID).db.execute("SELECT pg_advisory_xact_lock(726272)");
  const pending = command(p, native, create()).then(
    (value) => ({ value }),
    (error) => ({ error }),
  );
  try {
    await waitLock(726272);
    await logoutOperation({
      collection: p.collections.staff,
      req: await createLocalReq({ user, req: { transactionID } }, p),
    });
    await p.db.commitTransaction(transactionID);
  } catch (error) {
    await p.db.rollbackTransaction(transactionID);
    throw error;
  }
  const loggedOut = await pending;
  assert.ok("error" in loggedOut);
  assert.equal(status(loggedOut.error), 401);
  assert.equal((await p.auth({ headers })).user, null);

  const switched = await p.login({ collection: "staff", data: { email: admin.email, password } });
  const switchedActor = await authenticateCrm(
    p,
    new Headers({ authorization: `JWT ${switched.token}` }),
  );
  const beforeSwitch = await databaseFingerprints(db);
  await assert.rejects(
    () => command(p, switchedActor, submitted),
    (error) => status(error) === 403,
  );
  assert.deepEqual(
    await databaseFingerprints(db),
    beforeSwitch,
    "native account switch cannot replay manager's original body",
  );

  const secondLogin = await p.login({
    collection: "staff",
    data: { email: manager.email, password },
  });
  const secondHeaders = new Headers({ authorization: `JWT ${secondLogin.token}` });
  const secondActor = await authenticateCrm(p, secondHeaders);
  const secondUser = (await p.auth({ headers: secondHeaders })).user;
  assert.ok(secondUser);
  const committedBeforeLogout = create();
  const commandFirst = await queued(
    "audit-events",
    (args) =>
      args.data.entity === "provider-capabilities" && args.data.action === "capability:create",
    () => command(p, secondActor, committedBeforeLogout),
    async () =>
      logoutOperation({
        collection: p.collections.staff,
        req: await createLocalReq({ user: secondUser }, p),
      }),
    726272,
  );
  assert.ok("value" in commandFirst.writer && "value" in commandFirst.follower);
  const afterLogout = await databaseFingerprints(db);
  await assert.rejects(
    () => command(p, secondActor, committedBeforeLogout),
    (error) => status(error) === 401,
  );
  assert.deepEqual(await databaseFingerprints(db), afterLogout);
  const thirdLogin = await p.login({
    collection: "staff",
    data: { email: manager.email, password },
  });
  const freshActor = await authenticateCrm(
    p,
    new Headers({ authorization: `JWT ${thirdLogin.token}` }),
  );
  const recovered = await command(p, freshActor, committedBeforeLogout);
  assert.equal(recovered.replayed, true);
  assert.equal(recovered.revision, 1);

  const provider = await p.create({
    collection: "providers",
    user: admin,
    data: {
      name: "Fictional provider contact",
      email: "capability-race@example.invalid",
      organisation: "Fictional race provider",
      phone: "000",
      city: "Shanghai",
      languages: "English",
      capabilities: "Fictional scope",
      categories: ["business"],
      status: "applied",
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      owner: owner.id,
      team: teamID,
    },
  });
  const readProvider = () => p.findByID({ collection: "providers", id: provider.id, depth: 0 });
  const review = async (state: "verified" | "paused") =>
    reviewProvider(p, admin, {
      id: provider.id,
      status: state,
      key: randomUUID(),
      updatedAt: (await readProvider()).updatedAt,
      reason: "Fictional partner race",
    });
  await review("verified");
  const providerCapability = await command(p, actor, {
    ...create(),
    draft: { ...draft, subjectType: "provider", staff: null, provider: provider.id },
  });
  const providerVerify = () => ({ ...verify(), id: providerCapability.id });
  const pauseFirst = await queued(
    "audit-events",
    (args) =>
      args.data.entity === "providers" && String(args.data.action).startsWith("provider-review:"),
    () => review("paused"),
    () => command(p, actor, providerVerify()),
    726271,
  );
  assert.ok("value" in pauseFirst.writer && "error" in pauseFirst.follower);
  assert.equal(status(pauseFirst.follower.error), 409);
  await review("verified");
  const verifyFirst = await queued(
    "audit-events",
    (args) =>
      args.data.entity === "provider-capabilities" && args.data.action === "capability:verify",
    () => command(p, actor, providerVerify()),
    () => review("paused"),
    726271,
  );
  assert.ok("value" in verifyFirst.writer && "value" in verifyFirst.follower);
  assert.equal((await readProvider()).status, "paused");
  console.log(
    "PASS capability actual PG lock waits: role/team/deactivation, current owner, native logout272, partner pause/verification both orders",
  );
}

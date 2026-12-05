import assert from "node:assert/strict";
import { createLocalReq, logoutOperation, type Payload } from "payload";
import type pg from "pg";
import { catalogVersionRead as read } from "../../src/server/catalog/pricing-read";
import { catalogVersionCommand as command } from "../../src/server/catalog/pricing";
import { authenticateCrm } from "../../src/server/crm/access";
import { transactionSession } from "../../src/server/db-types";
import { versionCommandQueue } from "./version-command-races";
import { versionIntent } from "./version-command-fixtures";
import { waitForWorkerCondition as wait } from "./worker-result-barrier";
import type { VersionReadFixture } from "./version-read-fixture";
export async function versionReadRaces(p: Payload, db: pg.Client, x: VersionReadFixture) {
  let actor = x.actors.get(x.manager.id)!;
  const freshManager = async () => {
    const login = await p.login({
      collection: "staff",
      data: { email: x.manager.email, password: x.password },
    });
    actor = await authenticateCrm(p, new Headers({ authorization: `JWT ${login.token}` }));
  };
  const q = { expectedActorID: actor.id, teamID: x.team.id, kind: "cost" };
  const queued = versionCommandQueue(p, db);
  const status = (e: unknown) => (e as { status: number }).status;
  const waitLock = (lock: number) =>
    wait(
      async () =>
        !!(
          await db.query(
            "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=0 AND objid=$1 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
            [lock],
          )
        ).rowCount,
      "read actual lock wait",
      undefined,
      10000,
    );
  const readFirst = async (
    reader: () => Promise<unknown>,
    follower: () => Promise<unknown>,
    lock: number | null,
  ) => {
    let held = false,
      release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const original = p.find;
    p.find = (async (args: Parameters<Payload["find"]>[0]) => {
      if (args.collection.startsWith("catalog-") && !held) {
        held = true;
        await gate;
      }
      return original.call(p, args);
    }) as Payload["find"];
    const reading = reader();
    let following: Promise<unknown> | undefined;
    try {
      await wait(async () => held, "reader holding actual shared locks", undefined, 10000);
      let finished = false;
      following = follower().finally(() => {
        finished = true;
      });
      if (lock === null)
        await wait(async () => finished, "second shared reader completed", undefined, 10000);
      else await waitLock(lock);
      release();
      return { reader: await reading, follower: await following };
    } finally {
      release();
      await Promise.allSettled([reading, following]);
      p.find = original;
    }
  };
  for (const change of [
    { role: "operations" as const },
    { active: false },
    { team: x.foreign.id },
  ]) {
    const writer = () =>
      p.update({ collection: "staff", id: x.manager.id, user: x.admin, data: change });
    const reset = () =>
      p.update({
        collection: "staff",
        id: x.manager.id,
        user: x.admin,
        data: { role: "manager", active: true, team: x.team.id },
      });
    const result = await queued(
      "staff",
      (a) => a.originalDoc?.id === x.manager.id,
      writer,
      () => read(p, actor, q),
      726281,
    );
    assert.ok("value" in result.writer && "error" in result.follower);
    assert.equal(status(result.follower.error), 401);
    await reset();
    await freshManager();
    const reverse = await readFirst(() => read(p, actor, q), writer, 726281);
    assert.equal((reverse.reader as { totalDocs: number }).totalDocs, 51);
    await assert.rejects(
      () => read(p, actor, q),
      (e) => status(e) === 401,
    );
    await reset();
    await freshManager();
  }
  const move = () =>
    p.update({
      collection: "providers",
      id: x.provider.id,
      user: x.admin,
      data: { team: x.foreign.id, owner: x.foreignOperator.id },
    });
  const resetProvider = () =>
    p.update({
      collection: "providers",
      id: x.provider.id,
      user: x.admin,
      data: { team: x.team.id, owner: x.operator.id },
    });
  const moved = await queued(
    "audit-events",
    (a) => a.data.entity === "providers",
    move,
    () => read(p, actor, q),
    726271,
  );
  assert.ok("value" in moved.writer && "value" in moved.follower);
  assert.equal((moved.follower.value as { totalDocs: number }).totalDocs, 50);
  await resetProvider();
  assert.equal(
    ((await readFirst(() => read(p, actor, q), move, 726271)).reader as { totalDocs: number })
      .totalDocs,
    51,
  );
  await resetProvider();
  // A second reader must complete while the first reader still holds all three shared locks.
  const concurrent = await readFirst(
    () => read(p, actor, q),
    () => read(p, actor, q),
    null,
  );
  assert.equal((concurrent.reader as { totalDocs: number }).totalDocs, 51);
  assert.equal((concurrent.follower as { totalDocs: number }).totalDocs, 51);
  const body = versionIntent("price", x.team.id, x.manager.id);
  const priceQ = { ...q, kind: "price", page: 6 };
  const coherent = await readFirst(
    () => read(p, actor, priceQ),
    () => command(p, actor, body),
    726271,
  );
  assert.equal((coherent.reader as { totalDocs: number }).totalDocs, 101);
  assert.equal((await read(p, actor, priceQ)).totalDocs, 102);
  for (const reverse of [false, true]) {
    const login = await p.login({
      collection: "staff",
      data: { email: x.manager.email, password: x.password },
    });
    const headers = new Headers({ authorization: `JWT ${login.token}` });
    const native = await authenticateCrm(p, headers),
      user = (await p.auth({ headers })).user;
    assert.ok(user);
    if (reverse) {
      const result = await readFirst(
        () => read(p, native, q),
        async () =>
          logoutOperation({
            collection: p.collections.staff,
            req: await createLocalReq({ user }, p),
          }),
        726272,
      );
      assert.equal((result.reader as { totalDocs: number }).totalDocs, 51);
    } else {
      const tx = await p.db.beginTransaction();
      assert.ok(tx);
      await transactionSession(p, tx).db.execute("SELECT pg_advisory_xact_lock(726272)");
      const pending = read(p, native, q).then(
        (v) => ({ value: v }),
        (error) => ({ error }),
      );
      try {
        await waitLock(726272);
        await logoutOperation({
          collection: p.collections.staff,
          req: await createLocalReq({ user, req: { transactionID: tx } }, p),
        });
        await p.db.commitTransaction(tx);
      } catch (e) {
        await p.db.rollbackTransaction(tx);
        throw e;
      }
      const result = await pending;
      assert.ok("error" in result);
      assert.equal(status(result.error), 401);
    }
    await assert.rejects(
      () => read(p, { ...native }, q),
      (e) => status(e) === 401,
    );
    await assert.rejects(
      () => read(p, native, q),
      (e) => status(e) === 401,
    );
  }
  console.log(
    "PASS actual PG shared-reader and writer queues, team/role/active/reference moves and native logout both orders, stable count/docs",
  );
}

import assert from "node:assert/strict";
import { createLocalReq, logoutOperation, type Payload } from "payload";
import type pg from "pg";
import { catalogVersionCommand as command } from "../../src/server/catalog/pricing";
import { authenticateCrm } from "../../src/server/crm/access";
import { transactionSession } from "../../src/server/db-types";
import { versionCommandQueue } from "./version-command-races";
import { waitForWorkerCondition } from "./worker-result-barrier";
import { databaseFingerprints } from "./database-fingerprints";
import type { RetireFixture } from "./version-retire-fixture";
export async function retireRaces(p: Payload, db: pg.Client, x: RetireFixture) {
  let actor = x.actors.get(x.manager.id)!;
  const login = async () => {
    const result = await p.login({
      collection: "staff",
      data: { email: x.manager.email, password: x.password },
    });
    const headers = new Headers({ authorization: `JWT ${result.token}` });
    actor = await authenticateCrm(p, headers);
    const user = (await p.auth({ headers })).user;
    assert.ok(user);
    return user;
  };
  const queued = versionCommandQueue(p, db);
  const status = (e: unknown) => (e as { status: number }).status;
  const retired = (args: { data: Record<string, unknown> }) =>
    args.data.action === "catalog:retire";
  for (const same of [true, false]) {
    const body = x.intent(await x.fresh());
    const second = same
      ? body
      : { ...body, command: { ...body.command, operationKey: crypto.randomUUID() } };
    const before = await databaseFingerprints(db);
    const result = await queued(
      "audit-events",
      retired,
      () => command(p, actor, body),
      () => command(p, actor, second),
      726271,
    );
    assert.ok("value" in result.writer);
    if (same) {
      assert.ok("value" in result.follower);
      assert.equal((result.follower.value as { replayed: boolean }).replayed, true);
    } else {
      assert.ok("error" in result.follower);
      assert.equal(status(result.follower.error), 409);
    }
    const after = await databaseFingerprints(db);
    for (const table of ["audit_events", "catalog_version_events"])
      assert.equal(
        Number(after.find((r) => r.table === table)!.count),
        Number(before.find((r) => r.table === table)!.count) + 1,
      );
    const other = before.filter(
      (r) =>
        !["audit_events", "catalog_version_events", "catalog_price_versions"].includes(r.table),
    );
    assert.deepEqual(await databaseFingerprints(db, other), other);
  }
  for (const change of [
    { role: "operations" as const },
    { active: false },
    { team: x.foreign.id },
  ]) {
    const reset = async () => {
      await p.update({
        collection: "staff",
        id: x.manager.id,
        user: x.admin,
        data: { role: "manager", active: true, team: x.team.id },
      });
      await login();
    };
    const edit = () =>
      p.update({ collection: "staff", id: x.manager.id, user: x.admin, data: change });
    const body = x.intent(await x.fresh());
    const result = await queued(
      "staff",
      (a) => a.originalDoc?.id === x.manager.id,
      edit,
      () => command(p, actor, body),
      726281,
    );
    assert.ok("value" in result.writer && "error" in result.follower);
    assert.equal(status(result.follower.error), 401);
    assert.equal(
      (await p.findByID({ collection: "catalog-price-versions", id: body.command.target })).state,
      "effective",
    );
    await reset();
    const reverse = await queued(
      "audit-events",
      retired,
      () => command(p, actor, body),
      edit,
      726281,
    );
    assert.ok("value" in reverse.writer && "value" in reverse.follower);
    await assert.rejects(
      () => command(p, actor, body),
      (e) => status(e) === 401,
    );
    await reset();
    const before = await databaseFingerprints(db);
    assert.equal((await command(p, actor, body)).replayed, true);
    assert.deepEqual(await databaseFingerprints(db), before);
  }
  const move = () =>
    p.update({ collection: "staff", id: x.other.id, user: x.admin, data: { team: x.foreign.id } });
  const restore = () =>
    p.update({ collection: "staff", id: x.other.id, user: x.admin, data: { team: x.team.id } });
  const moved = x.intent(await x.fresh("cost"));
  const result = await queued(
    "staff",
    (a) => a.originalDoc?.id === x.other.id,
    move,
    () => command(p, actor, moved),
    726281,
  );
  assert.ok("error" in result.follower);
  assert.equal(status(result.follower.error), 404);
  await restore();
  const reverse = await queued(
    "audit-events",
    retired,
    () => command(p, actor, moved),
    move,
    726281,
  );
  assert.ok("value" in reverse.writer && "value" in reverse.follower);
  const movedSnapshot = await databaseFingerprints(db);
  await assert.rejects(
    () => command(p, actor, moved),
    (e) => status(e) === 404,
  );
  assert.deepEqual(await databaseFingerprints(db), movedSnapshot);
  await restore();
  for (const reverseOrder of [false, true]) {
    const user = await login(),
      body = x.intent(await x.fresh());
    if (reverseOrder) {
      const result = await queued(
        "audit-events",
        retired,
        () => command(p, actor, body),
        async () =>
          logoutOperation({
            collection: p.collections.staff,
            req: await createLocalReq({ user }, p),
          }),
        726272,
      );
      assert.ok("value" in result.writer && "value" in result.follower);
    } else {
      const tx = await p.db.beginTransaction();
      assert.ok(tx);
      await transactionSession(p, tx).db.execute("SELECT pg_advisory_xact_lock(726272)");
      const pending = command(p, actor, body).then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
      try {
        await waitForWorkerCondition(
          async () =>
            !!(
              await db.query(
                "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=0 AND objid=726272 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
              )
            ).rowCount,
          "retire actual logout lock",
          undefined,
          10000,
        );
        await logoutOperation({
          collection: p.collections.staff,
          req: await createLocalReq({ user, req: { transactionID: tx } }, p),
        });
        await p.db.commitTransaction(tx);
      } catch (e) {
        await p.db.rollbackTransaction(tx);
        throw e;
      }
      const outcome = await pending;
      assert.ok("error" in outcome);
      assert.equal(status(outcome.error), 401);
    }
    const snapshot = await databaseFingerprints(db);
    await assert.rejects(
      () => command(p, actor, body),
      (e) => status(e) === 401,
    );
    assert.deepEqual(await databaseFingerprints(db), snapshot);
  }
  console.log(
    "PASS retirement actual PG same/different-key contention, native role/active/team/logout and moved-reference lock waits both orders, exact replay zero writes",
  );
}

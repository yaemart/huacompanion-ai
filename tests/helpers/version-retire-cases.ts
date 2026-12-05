import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import type { Payload } from "payload";
import type pg from "pg";
import { catalogVersionCommand as command } from "../../src/server/catalog/pricing";
import { parseCatalogIntent } from "../../src/lib/catalog-version-command";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { databaseFingerprints } from "./database-fingerprints";
import type { RetireFixture } from "./version-retire-fixture";
export async function retireCases(p: Payload, db: pg.Client, x: RetireFixture) {
  const actor = x.actors.get(x.manager.id)!;
  const denied = async (run: () => Promise<unknown>, status: number) => {
    const before = await databaseFingerprints(db);
    await assert.rejects(run, (e: unknown) => (e as { status: number }).status === status);
    assert.deepEqual(await databaseFingerprints(db), before);
  };
  const target = await x.fresh(),
    body = x.intent(target);
  await denied(() => command(p, { ...actor }, body), 401);
  await denied(() => command(p, JSON.parse(JSON.stringify(actor)), body), 401);
  await denied(
    () => command(p, x.actors.get(x.operator.id)!, x.intent(target, x.operator.id)),
    403,
  );
  await denied(
    () => command(p, x.actors.get(x.outsider.id)!, x.intent(target, x.outsider.id)),
    404,
  );
  await denied(() => command(p, x.actors.get(x.admin.id)!, body), 403);
  const adminTarget = await x.fresh();
  assert.equal(
    (await command(p, x.actors.get(x.admin.id)!, x.intent(adminTarget, x.admin.id))).state,
    "retired",
  );
  await denied(
    () =>
      command(
        p,
        x.actors.get(x.outsider.id)!,
        x.intent({ id: x.prices[0].id, kind: "price" }, x.outsider.id),
      ),
    404,
  );
  await denied(
    () => command(p, actor, { ...body, command: { ...body.command, reason: " " } }),
    400,
  );
  await denied(
    () => command(p, actor, { ...body, command: { ...body.command, expectedRevision: 2 } }),
    409,
  );
  await denied(
    () => command(p, actor, { ...body, command: { ...body.command, action: "approve" } }),
    503,
  );
  for (const row of [x.prices[0], x.prices[2], x.prices[4]])
    await denied(
      () =>
        command(p, actor, {
          ...x.intent({ id: row.id, kind: "price" }),
          command: {
            ...x.intent({ id: row.id, kind: "price" }).command,
            expectedRevision: row.id === x.prices[0].id ? 4 : row.id === x.prices[2].id ? 2 : 1,
          },
        }),
      409,
    );
  // Stop source price before cost; stale/paused capability must not keep a version in service.
  const sourcePrice = await x.fresh("price", {
    scopeSnapshot: {
      ...(x.prices[1].definition as { scopeSnapshot: object }).scopeSnapshot,
      included: "unique retired source",
    },
  });
  const source = await p.findByID({
    collection: "catalog-price-versions",
    id: sourcePrice.id,
    depth: 0,
  });
  await command(p, actor, x.intent(sourcePrice));
  const cost = await x.fresh("cost", { scopeRevision: source.scopeRevision });
  await p.update({ collection: "staff", id: x.other.id, user: x.admin, data: { active: false } });
  const old = await p.findByID({ collection: "catalog-cost-versions", id: cost.id, depth: 0 });
  assert.equal((await command(p, actor, x.intent(cost))).state, "retired");
  const retired = await p.findByID({ collection: "catalog-cost-versions", id: cost.id, depth: 0 });
  assert.deepEqual(retired.definition, old.definition);
  await p.update({ collection: "staff", id: x.other.id, user: x.admin, data: { active: true } });
  const moved = await x.fresh("cost");
  await p.update({
    collection: "staff",
    id: x.other.id,
    user: x.admin,
    data: { team: x.foreign.id },
  });
  await denied(() => command(p, actor, x.intent(moved)), 404);
  await p.update({ collection: "staff", id: x.other.id, user: x.admin, data: { team: x.team.id } });
  const supplier = await x.fresh("cost", {
    fulfillment: "supplier",
    subjectType: "provider",
    subjectID: x.provider.id,
    validFrom: "2020-01-01T00:00:00.000Z",
    validUntil: "2020-02-01T00:00:00.000Z",
  });
  await p.update({
    collection: "providers",
    id: x.provider.id,
    user: x.admin,
    data: { team: x.foreign.id, owner: x.foreignOperator.id },
  });
  await denied(() => command(p, actor, x.intent(supplier)), 404);
  await p.update({
    collection: "providers",
    id: x.provider.id,
    user: x.admin,
    data: { team: x.team.id, owner: x.operator.id },
  });
  assert.equal((await command(p, actor, x.intent(supplier))).state, "retired");
  const multi = x.actors.get(x.multi.id)!;
  assert.equal((await command(p, multi, x.intent(await x.fresh(), x.multi.id))).state, "retired");
  await p.update({
    collection: "staff",
    id: x.multi.id,
    user: x.admin,
    data: { additionalRoles: [] },
  });
  const revokedTarget = await x.fresh();
  await denied(() => command(p, multi, x.intent(revokedTarget, x.multi.id)), 401);
  // Real commit followed by a missing independent acknowledgement, then a fresh process replay.
  const lostBody = x.intent(await x.fresh());
  const lost = new Proxy(p, {
    get(t, k) {
      if (k !== "findByID") return Reflect.get(t, k);
      return async (args: Parameters<Payload["findByID"]>[0]) =>
        args.collection === "catalog-version-events" ? undefined : p.findByID(args);
    },
  });
  await assert.rejects(
    () => command(lost, actor, lostBody),
    (e: unknown) => (e as { status: number }).status === 503,
  );
  const login = await p.login({
    collection: "staff",
    data: { email: x.manager.email, password: x.password },
  });
  const beforeChild = await databaseFingerprints(db);
  const output = execFileSync(
    process.execPath,
    ["--import", "tsx", "tests/helpers/version-retire-process.ts"],
    {
      env: {
        ...process.env,
        HUA_VERSION_REPLAY: JSON.stringify({ token: login.token, body: lostBody }),
      },
      encoding: "utf8",
      timeout: 120000,
    },
  );
  const line = output.split("\n").find((l) => l.startsWith("RETIRE_RECEIPT "));
  assert.ok(line);
  assert.deepEqual(JSON.parse(line.slice(15)), {
    operationKey: lostBody.command.operationKey,
    kind: "price",
    id: lostBody.command.target,
    revision: 4,
    state: "retired",
    replayed: true,
  });
  assert.deepEqual(await databaseFingerprints(db), beforeChild);
  await denied(
    () => command(p, actor, { ...lostBody, command: { ...lostBody.command, reason: "changed" } }),
    409,
  );
  await denied(
    () =>
      command(p, actor, {
        ...lostBody,
        command: { ...lostBody.command, operationKey: randomUUID(), expectedRevision: 4 },
      }),
    409,
  );
  for (const table of ["audit_events", "catalog_version_events"]) {
    const failed = x.intent(await x.fresh());
    await db.query(`CREATE FUNCTION retire_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture failure' USING ERRCODE='23514'; END $$;
      CREATE TRIGGER retire_fail BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION retire_fail()`);
    try {
      await denied(() => command(p, actor, failed), 503);
    } finally {
      await db.query(`DROP TRIGGER retire_fail ON ${table}; DROP FUNCTION retire_fail()`);
    }
    assert.equal((await command(p, actor, failed)).replayed, false);
  }
  const deferred = x.intent(await x.fresh());
  await db.query(`CREATE FUNCTION retire_deferred() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture deferred' USING ERRCODE='23514'; END $$;
    CREATE CONSTRAINT TRIGGER retire_deferred AFTER INSERT ON catalog_version_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION retire_deferred()`);
  try {
    await denied(() => command(p, actor, deferred), 503);
  } finally {
    await db.query(
      "DROP TRIGGER retire_deferred ON catalog_version_events; DROP FUNCTION retire_deferred()",
    );
  }
  assert.equal((await command(p, actor, deferred)).state, "retired");
  // Even a correctly signed result must have the retirement state and a retired target.
  for (const state of ["draft", "retired"]) {
    const b = x.intent(await x.fresh()),
      r = {
        operationKey: b.command.operationKey,
        kind: "price",
        id: b.command.target,
        revision: 4,
        state,
        replayed: false,
      };
    const hash = (s: string) => createHmac("sha256", p.secret).update(s).digest("hex");
    await p.create({
      collection: "catalog-version-events",
      context: { versionStorageToken },
      data: {
        key: `${x.manager.id}:${b.command.operationKey}`,
        actor: x.manager.id,
        team: x.team.id,
        price: b.command.target,
        cost: null,
        kind: "price",
        action: "retire",
        operationKey: b.command.operationKey,
        inputDigest: hash("catalog-input-v1:" + JSON.stringify(parseCatalogIntent(b))),
        epoch: hash("catalog-epoch-v1"),
        resultDigest: hash("catalog-result-v1:" + JSON.stringify(Object.values(r))),
        result: r,
      },
    });
    await denied(() => command(p, actor, b), 503);
  }
  console.log(
    "PASS retirement native authority/legacy states, paused subject and stopped price, " +
      "real faults/COMMIT rollback, independent loss/fresh-process replay, forged signed state/target rejection",
  );
}

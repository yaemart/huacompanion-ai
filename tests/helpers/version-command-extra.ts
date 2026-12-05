import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import type { Payload } from "payload";
import type pg from "pg";
import type { Staff } from "../../payload-types";
import { catalogVersionCommand as command } from "../../src/server/catalog/pricing";
import { parseCatalogIntent, type VersionReceipt } from "../../src/lib/catalog-version-command";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { versionIntent } from "./version-command-fixtures";
import { databaseFingerprints } from "./database-fingerprints";
export async function versionCommandExtra(
  p: Payload,
  db: pg.Client,
  staff: Staff[],
  teamID: number,
  original: ReturnType<typeof versionIntent>,
  created: VersionReceipt,
) {
  const [admin, manager] = staff;
  const actor = { ...manager, collection: "staff" as const };
  const fresh = () => ({
    ...original,
    command: { ...original.command, operationKey: randomUUID() },
  });
  const denied = async (run: () => Promise<unknown>, status: number | number[]) => {
    const before = await databaseFingerprints(db);
    await assert.rejects(run, (error: unknown) =>
      (Array.isArray(status) ? status : [status]).includes((error as { status: number }).status),
    );
    assert.deepEqual(await databaseFingerprints(db), before);
  };
  const lost = fresh();
  let receipt!: VersionReceipt;
  await assert.rejects(async () => {
    receipt = await command(p, actor, lost);
    throw Error("Fictional response lost after real commit");
  }, /response lost/);
  const beforeChild = await databaseFingerprints(db);
  const output = execFileSync(
    process.execPath,
    ["--import", "tsx", "tests/helpers/version-command-process.ts"],
    {
      env: {
        ...process.env,
        HUA_VERSION_REPLAY: JSON.stringify({ actorID: manager.id, body: lost }),
      },
      encoding: "utf8",
      timeout: 120000,
    },
  );
  const line = output.split("\n").find((v) => v.startsWith("VERSION_RECEIPT "));
  assert.ok(line);
  assert.deepEqual(JSON.parse(line.slice("VERSION_RECEIPT ".length)), {
    ...receipt,
    replayed: true,
  });
  assert.deepEqual(await databaseFingerprints(db), beforeChild, "new process ACK writes nothing");
  for (const table of ["audit_events", "catalog_version_events"]) {
    await db.query(`CREATE FUNCTION version_fixture_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Fictional ${table} insert failure' USING ERRCODE='23514'; END $$;
      CREATE TRIGGER version_fixture_fail BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION version_fixture_fail()`);
    const failed = fresh();
    try {
      await denied(() => command(p, actor, failed), 503);
    } finally {
      await db.query(
        `DROP TRIGGER version_fixture_fail ON ${table}; DROP FUNCTION version_fixture_fail()`,
      );
    }
    assert.equal((await command(p, actor, failed)).replayed, false);
  }
  await db.query(`CREATE FUNCTION version_fixture_deferred() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Fictional deferred COMMIT failure' USING ERRCODE='23514'; END $$;
    CREATE CONSTRAINT TRIGGER version_fixture_deferred AFTER INSERT ON catalog_version_events
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION version_fixture_deferred()`);
  const deferred = fresh();
  try {
    await denied(() => command(p, actor, deferred), 503);
  } finally {
    await db.query(
      "DROP TRIGGER version_fixture_deferred ON catalog_version_events; DROP FUNCTION version_fixture_deferred()",
    );
  }
  assert.equal((await command(p, actor, deferred)).replayed, false);
  const known = (await p.find({ collection: "catalog-version-events", limit: 1, depth: 0 }))
    .docs[0];
  const { id, createdAt, updatedAt, ...saved } = known;
  void [id, createdAt, updatedAt];
  const key = randomUUID();
  const data = { ...saved, key: `${manager.id}:${key}`, operationKey: key };
  for (const user of [undefined, ...staff]) {
    const options = { collection: "catalog-version-events" as const, user, overrideAccess: false };
    for (const run of [
      () => p.find(options),
      () => p.count(options),
      () => p.findVersions(options),
      () => p.findByID({ ...options, id: known.id, depth: 2 }),
      () => p.findByID({ ...options, id: 2147483647 }),
      () => p.create({ ...options, data }),
      () => p.update({ ...options, id: known.id, data: { action: "submit" } }),
      () => p.delete({ ...options, id: known.id }),
    ])
      await denied(run, [403, 404]);
  }
  await denied(() => p.create({ collection: "catalog-version-events", data }), 503);
  await denied(
    () =>
      p.create({
        collection: "catalog-version-events",
        data,
        context: { versionStorageToken: Symbol("fake") },
      }),
    503,
  );
  await denied(
    () =>
      p.update({
        collection: "catalog-version-events",
        id: known.id,
        data: { action: "submit" },
        context: { versionStorageToken },
      }),
    503,
  );
  await denied(
    () =>
      p.delete({
        collection: "catalog-version-events",
        id: known.id,
        context: { versionStorageToken },
      }),
    403,
  );
  const hash = (value: string) => createHmac("sha256", p.secret).update(value).digest("hex");
  for (const extra of [false, true]) {
    const body = {
      expectedActorID: manager.id,
      teamID,
      command: {
        kind: "price",
        action: "submit",
        operationKey: randomUUID(),
        target: created.id,
        expectedRevision: 1,
        reason: "Fictional corrupt ACK",
      },
    };
    const result = {
      operationKey: body.command.operationKey,
      kind: "price",
      id: created.id,
      revision: 2,
      state: "review",
      replayed: false,
      ...(extra ? { privateCost: "must never escape" } : {}),
    };
    await p.create({
      collection: "catalog-version-events",
      context: { versionStorageToken },
      data: {
        key: `${manager.id}:${body.command.operationKey}`,
        actor: manager.id,
        team: teamID,
        kind: "price",
        action: "submit",
        price: created.id,
        cost: null,
        operationKey: body.command.operationKey,
        result,
        epoch: hash("catalog-epoch-v1"),
        inputDigest: hash("catalog-input-v1:" + JSON.stringify(parseCatalogIntent(body))),
        resultDigest: extra
          ? hash(
              "catalog-result-v1:" +
                JSON.stringify([
                  result.operationKey,
                  result.kind,
                  result.id,
                  result.revision,
                  result.state,
                  result.replayed,
                ]),
            )
          : "0".repeat(64),
      },
    });
    await denied(() => command(p, actor, body), 503);
  }
  const secret = p.secret;
  try {
    p.secret = randomUUID();
    await denied(() => command(p, actor, original), 409);
  } finally {
    p.secret = secret;
  }
  await p.update({
    collection: "staff",
    id: manager.id,
    user: admin,
    data: { team: staff.at(-1)!.team },
  });
  await denied(() => command(p, actor, original), 404);
  await p.update({
    collection: "staff",
    id: manager.id,
    user: admin,
    data: { team: teamID, active: false },
  });
  await denied(() => command(p, actor, original), 403);
  await p.update({ collection: "staff", id: manager.id, user: admin, data: { active: true } });
  await (
    await import("./version-command-references")
  ).versionCommandReferences(p, db, staff, teamID);
  console.log(
    "PASS catalog fresh-process lost-response recovery, real audit/event/deferred COMMIT rollback, current scope, closed Local API and signed ACK tamper rejection",
  );
}

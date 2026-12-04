import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import type { Payload } from "payload";
import type pg from "pg";
import type { Staff } from "../../payload-types";
import { providerCapabilityCommand as command } from "../../src/server/catalog/capabilities";
import { parseCapabilityCommand } from "../../src/lib/capability-command";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import { relationID } from "../../src/cms/access";
import { databaseFingerprints } from "./database-fingerprints";
import { draftFixture } from "./capability-command-fixtures";

export async function capabilityExtra(
  p: Payload,
  db: pg.Client,
  staff: Staff[],
  teamID: number,
  ownerID: number,
) {
  const manager = staff[1];
  const actor = { ...manager, collection: "staff" as const };
  const original = {
    action: "create",
    operationKey: randomUUID(),
    expectedActorID: manager.id,
    teamID,
    expectedRevision: 0,
    reason: "Fictional response lost after commit",
    draft: { ...draftFixture(), staff: ownerID, owner: ownerID, backup: null },
  };
  let created!: Awaited<ReturnType<typeof command>>;
  await assert.rejects(async () => {
    created = await command(p, actor, original);
    throw Error("Fictional application response lost after commit");
  }, /response lost after commit/);
  const beforeChild = await databaseFingerprints(db);
  const output = execFileSync(
    process.execPath,
    ["--import", "tsx", "tests/helpers/capability-command-process.ts"],
    {
      env: {
        ...process.env,
        HUA_CAPABILITY_REPLAY: JSON.stringify({ actorID: manager.id, body: original }),
      },
      encoding: "utf8",
      timeout: 120000,
    },
  );
  const line = output.split("\n").find((line) => line.startsWith("CAPABILITY_RECEIPT "));
  assert.ok(line);
  assert.deepEqual(JSON.parse(line.slice("CAPABILITY_RECEIPT ".length)), {
    ...created,
    replayed: true,
  });
  assert.deepEqual(
    await databaseFingerprints(db),
    beforeChild,
    "fresh process replays original body and revision without writes",
  );
  await p.update({ collection: "staff", id: ownerID, user: staff[0], data: { active: false } });
  const inactive = await databaseFingerprints(db);
  assert.deepEqual(await command(p, actor, original), { ...created, replayed: true });
  assert.deepEqual(
    await databaseFingerprints(db),
    inactive,
    "resource pause does not replace historical receipt",
  );
  const foreignID = relationID(staff[5].team);
  assert.equal(typeof foreignID, "number");
  await p.update({
    collection: "staff",
    id: ownerID,
    user: staff[0],
    data: { team: Number(foreignID) },
  });
  const moved = await databaseFingerprints(db);
  await assert.rejects(
    () => command(p, actor, original),
    (e: unknown) => (e as { status: number }).status === 404,
  );
  assert.deepEqual(
    await databaseFingerprints(db),
    moved,
    "old team cannot recover moved-subject receipt",
  );
  await p.update({
    collection: "staff",
    id: ownerID,
    user: staff[0],
    data: { active: true, team: teamID },
  });
  for (const table of ["audit_events", "capability_operations"]) {
    await db.query(`CREATE FUNCTION capability_fixture_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Fictional ${table} failure'; END $$;
      CREATE TRIGGER capability_fixture_fail BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION capability_fixture_fail()`);
    const failed = { ...original, operationKey: randomUUID() };
    const before = await databaseFingerprints(db);
    try {
      await assert.rejects(
        () => command(p, actor, failed),
        (e: unknown) => (e as { status: number }).status === 503,
      );
      assert.deepEqual(
        await databaseFingerprints(db),
        before,
        `${table} failure rolls back capability, audit and receipt`,
      );
    } finally {
      await db.query(
        `DROP TRIGGER capability_fixture_fail ON ${table}; DROP FUNCTION capability_fixture_fail()`,
      );
    }
    assert.equal(
      (await command(p, actor, failed)).revision,
      1,
      "same original key succeeds only after whole rollback",
    );
  }
  const known = (await p.find({ collection: "capability-operations", limit: 1, depth: 0 })).docs[0];
  const { id, createdAt, updatedAt, ...stored } = known;
  void [id, createdAt, updatedAt];
  const freshKey = randomUUID();
  const data = { ...stored, key: `${relationID(known.actor)}:${freshKey}`, operationKey: freshKey };
  const beforeDenied = await databaseFingerprints(db);
  for (const user of [undefined, ...staff]) {
    for (const run of [
      () => p.find({ collection: "capability-operations", user, overrideAccess: false }),
      () => p.count({ collection: "capability-operations", user, overrideAccess: false }),
      () => p.create({ collection: "capability-operations", user, overrideAccess: false, data }),
      () =>
        p.findByID({
          collection: "capability-operations",
          id: known.id,
          user,
          overrideAccess: false,
          depth: 2,
        }),
      () =>
        p.update({
          collection: "capability-operations",
          id: known.id,
          user,
          overrideAccess: false,
          data: { action: "pause" },
        }),
      () =>
        p.delete({
          collection: "capability-operations",
          id: known.id,
          user,
          overrideAccess: false,
        }),
    ])
      await assert.rejects(run, (e: unknown) => (e as { status: number }).status === 403);
  }
  const expectedStatus = (status: number) => (error: unknown) =>
    (error as { status: number }).status === status;
  await assert.rejects(
    () => p.create({ collection: "capability-operations", data }),
    expectedStatus(503),
  );
  await assert.rejects(
    () =>
      p.create({
        collection: "capability-operations",
        data,
        context: { capabilityWriteToken: "fake" },
      }),
    expectedStatus(503),
  );
  await assert.rejects(
    () =>
      p.update({
        collection: "capability-operations",
        id: known.id,
        context: { capabilityWriteToken },
        data: { action: "pause" },
      }),
    expectedStatus(503),
  );
  await assert.rejects(
    () =>
      p.delete({
        collection: "capability-operations",
        id: known.id,
        context: { capabilityWriteToken },
      }),
    expectedStatus(403),
  );
  assert.deepEqual(await databaseFingerprints(db), beforeDenied);
  const hash = (value: string) => createHmac("sha256", p.secret).update(value).digest("hex");
  for (const extra of [false, true]) {
    const body = {
      action: "pause",
      operationKey: randomUUID(),
      expectedActorID: manager.id,
      teamID,
      expectedRevision: 1,
      id: created.id,
      reason: "Fictional malformed receipt",
    };
    const result = {
      operationKey: body.operationKey,
      id: created.id,
      revision: 2,
      replayed: false,
      ...(extra ? { privateEvidence: "must never return" } : {}),
    };
    await p.create({
      collection: "capability-operations",
      context: { capabilityWriteToken },
      data: {
        key: `${manager.id}:${body.operationKey}`,
        actor: manager.id,
        team: teamID,
        capability: created.id,
        operationKey: body.operationKey,
        action: body.action,
        result,
        epoch: hash("capability-epoch-v1"),
        inputDigest: hash("capability-input-v1:" + JSON.stringify(parseCapabilityCommand(body))),
        resultDigest: extra
          ? hash(
              "capability-result-v1:" +
                JSON.stringify([result.operationKey, result.id, result.revision, result.replayed]),
            )
          : "0".repeat(64),
      },
    });
    const before = await databaseFingerprints(db);
    await assert.rejects(
      () => command(p, actor, body),
      (e: unknown) => (e as { status: number }).status === 503,
    );
    assert.deepEqual(await databaseFingerprints(db), before);
  }
  const originalSecret = p.secret;
  const beforeEpoch = await databaseFingerprints(db);
  try {
    p.secret = randomUUID();
    await assert.rejects(
      () => command(p, actor, original),
      (e: unknown) => (e as { status: number }).status === 409,
    );
    assert.deepEqual(await databaseFingerprints(db), beforeEpoch);
  } finally {
    p.secret = originalSecret;
  }
  console.log(
    "PASS capability fresh-process original-key recovery, real SQL audit/receipt rollback, closed local reads/history and immutable signed receipts",
  );
}

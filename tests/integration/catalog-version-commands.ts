import assert from "node:assert/strict";
import pg from "pg";
import { randomUUID } from "node:crypto";
import type { Staff } from "../../payload-types";
import type { CrmActor } from "../../src/server/crm/access";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { versionIntent } from "../helpers/version-command-fixtures";
import { databaseFingerprints } from "../helpers/database-fingerprints";
assertCrmTarget(process.env.DATABASE_URL ?? "");
assert.equal(process.env.APP_ENV, "local");
assert.equal(process.env.HUA_CRM_ISOLATED, "true");
assert.equal(process.env.HUA_DEMO_SCHEMA_PUSH, "false");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let payload: Awaited<ReturnType<typeof import("payload").getPayload>> | undefined;
try {
  assert.ok(
    (await db.query("SELECT to_regclass('public.catalog_version_events') AS name")).rows[0].name,
  );
  const { getPayload } = await import("payload");
  const p = (payload = await getPayload({
    config: (await import("../../src/payload.config")).default,
  }));
  const { catalogVersionCommand: command } = await import("../../src/server/catalog/pricing");
  const password = randomUUID();
  const team = await p.create({
    collection: "teams",
    data: { name: "Fictional version commands" },
  });
  const foreign = await p.create({ collection: "teams", data: { name: "Fictional outside team" } });
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional admin",
      email: `${randomUUID()}@example.invalid`,
      password,
      role: "admin",
      active: true,
      team: team.id,
    },
  });
  const employee = async (role: Staff["role"], teamID = team.id) =>
    p.create({
      collection: "staff",
      user: admin,
      data: {
        name: `Fictional ${role}`,
        email: `${randomUUID()}@example.invalid`,
        password,
        role,
        team: teamID,
        active: true,
      },
    });
  const manager = await employee("manager"),
    other = await employee("manager"),
    operator = await employee("operations"),
    editor = await employee("editor"),
    reviewer = await employee("reviewer"),
    outsider = await employee("manager", foreign.id);
  const staff = [admin, manager, other, operator, editor, reviewer, outsider];
  const actor = (s = manager) => ({ ...s, collection: "staff" as const });
  const intent = (kind: "price" | "cost" = "price", s = manager) => {
    const value = versionIntent(kind, team.id, s.id);
    value.command.operationKey = randomUUID();
    if (kind === "cost")
      Object.assign(value.command.draft, {
        subjectType: null,
        subjectID: null,
        capabilityID: null,
        scopeRevision: null,
      });
    return value;
  };
  const denied = async (run: () => Promise<unknown>, status: number) => {
    const before = await databaseFingerprints(db);
    await assert.rejects(run, (error: unknown) => (error as { status: number }).status === status);
    assert.deepEqual(await databaseFingerprints(db), before, "denial must preserve all rows");
  };
  const finishMigration = await (
    await import("../helpers/version-command-migration")
  ).versionCommandMigration(p, db, team.id, manager.id);
  await denied(() => command(p, undefined as unknown as CrmActor, intent()), 403);
  for (const s of [operator, editor, reviewer])
    await denied(() => command(p, actor(s), intent("price", s)), 403);
  await denied(() => command(p, { ...actor(), collection: "customers" }, intent()), 403);
  await denied(() => command(p, actor(outsider), intent("price", outsider)), 404);
  const original = intent();
  const created = await command(p, actor(), original);
  assert.deepEqual(Object.keys(created).sort(), [
    "id",
    "kind",
    "operationKey",
    "replayed",
    "revision",
    "state",
  ]);
  assert.equal(created.state, "draft");
  const load = () => p.findByID({ collection: "catalog-price-versions", id: created.id, depth: 0 });
  assert.equal((await load()).owner, manager.id);
  assert.equal((await load()).version, 8, "allocate after pre-existing historical version7");
  const snapshot = await databaseFingerprints(db);
  assert.deepEqual(await command(p, actor(), original), { ...created, replayed: true });
  assert.deepEqual(await databaseFingerprints(db), snapshot);
  await denied(() => command(p, actor(admin), original), 403);
  await denied(
    () => command(p, actor(), { ...original, command: { ...original.command, reason: "Changed" } }),
    409,
  );
  const costCollision = intent("cost");
  costCollision.command.operationKey = original.command.operationKey;
  await denied(() => command(p, actor(), costCollision), 409);
  const action = (name: string, revision: number, s = manager) => ({
    expectedActorID: s.id,
    teamID: team.id,
    command: {
      kind: "price",
      action: name,
      operationKey: randomUUID(),
      target: created.id,
      expectedRevision: revision,
      reason: "Fictional version lifecycle",
    },
  });
  await denied(() => command(p, actor(), action("submit", 2)), 409);
  await denied(() => command(p, actor(), action("approve", 1)), 503);
  await denied(() => command(p, actor(), action("retire", 1)), 401);
  const revised = {
    ...action("revise-draft", 1),
    command: {
      ...action("revise-draft", 1).command,
      draft: { ...original.command.draft, baseMinor: 12000 },
    },
  };
  assert.equal((await command(p, actor(), revised)).revision, 2);
  assert.equal((await command(p, actor(), action("submit", 2))).state, "review");
  await denied(() => command(p, actor(), action("reject", 3)), 403);
  assert.equal((await command(p, actor(other), action("reject", 3, other))).state, "draft");
  assert.equal((await load()).revision, 4);
  assert.deepEqual(
    await command(p, actor(), original),
    { ...created, replayed: true },
    "historical ACK stays revision1",
  );
  const same = intent();
  const concurrent = await Promise.all([command(p, actor(), same), command(p, actor(), same)]);
  assert.equal(concurrent[0].id, concurrent[1].id);
  assert.equal(concurrent.filter((r) => r.replayed).length, 1);
  const two = await Promise.all([command(p, actor(), intent()), command(p, actor(), intent())]);
  const versions = await Promise.all(
    two.map((r) => p.findByID({ collection: "catalog-price-versions", id: r.id, depth: 0 })),
  );
  assert.deepEqual(
    versions.map((v) => v.version).sort((a, b) => a - b),
    [10, 11],
  );
  const currentRevision = (await load()).revision;
  const race = await Promise.allSettled(
    [1, 2].map(() => command(p, actor(), action("submit", currentRevision))),
  );
  assert.equal(race.filter((v) => v.status === "fulfilled").length, 1);
  assert.equal(
    (race.find((v) => v.status === "rejected") as PromiseRejectedResult).reason.status,
    409,
  );
  const cost = intent("cost");
  cost.command.draft.scopeRevision = (await load()).scopeRevision;
  const costResult = await command(p, actor(), cost);
  assert.equal(costResult.kind, "cost");
  assert.equal(
    (await p.findByID({ collection: "catalog-cost-versions", id: costResult.id, depth: 0 }))
      .version,
    1,
  );
  const costNext = await command(p, actor(), {
    ...cost,
    command: { ...cost.command, operationKey: randomUUID() },
  });
  assert.equal(
    (await p.findByID({ collection: "catalog-cost-versions", id: costNext.id, depth: 0 })).version,
    2,
  );
  await denied(
    () =>
      command(p, actor(), {
        ...cost,
        command: {
          ...cost.command,
          operationKey: randomUUID(),
          draft: { ...cost.command.draft, scopeRevision: "a".repeat(64) },
        },
      }),
    409,
  );
  await (
    await import("../helpers/version-command-extra")
  ).versionCommandExtra(p, db, staff, team.id, original, created);
  await (
    await import("../helpers/version-command-races")
  ).versionCommandRaces(p, db, admin, manager, team.id, foreign.id, password);
  await (
    await import("../helpers/version-command-review")
  ).versionCommandReview(p, db, admin, manager);
  await finishMigration();
  console.log(
    "PASS catalog commands: current authorization, price/cost lifecycle, business versions, exact ACK, concurrency and no partial denial",
  );
} finally {
  await payload?.destroy();
  await db.end();
}
process.exit(0);

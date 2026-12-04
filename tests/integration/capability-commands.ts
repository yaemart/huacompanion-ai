import assert from "node:assert/strict";
import pg from "pg";
import { randomUUID } from "node:crypto";
import type { Staff } from "../../payload-types";
import type { CrmActor } from "../../src/server/crm/access";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { draftFixture } from "../helpers/capability-command-fixtures";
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
    (await db.query("SELECT to_regclass('public.capability_operations') AS name")).rows[0].name,
    "capability operation migration must create the immutable receipt table",
  );
  const { getPayload } = await import("payload");
  const p = (payload = await getPayload({
    config: (await import("../../src/payload.config")).default,
  }));
  const { providerCapabilityCommand: command } =
    await import("../../src/server/catalog/capabilities");
  const password = randomUUID();
  let admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional capability administrator",
      email: `${randomUUID()}@example.invalid`,
      password,
      role: "admin",
      active: true,
    },
  });
  const team = await p.create({ collection: "teams", data: { name: "Fictional capability team" } });
  const foreign = await p.create({ collection: "teams", data: { name: "Fictional foreign team" } });
  admin = await p.update({
    collection: "staff",
    id: admin.id,
    user: admin,
    data: { team: team.id },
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
    operator = await employee("operations"),
    editor = await employee("editor"),
    reviewer = await employee("reviewer"),
    outsider = await employee("manager", foreign.id);
  const actor = (staff: Staff) => ({ ...staff, collection: "staff" as const });
  const finishMigration = await (
    await import("../helpers/capability-command-migration")
  ).capabilityMigration(p, db, {
    admin: admin.id,
    owner: operator.id,
    team: team.id,
  });
  const draft = {
    ...draftFixture(),
    staff: operator.id,
    owner: operator.id,
    backup: null,
    validFrom: new Date(Date.now() - 3600000).toISOString(),
    validUntil: new Date(Date.now() + 30 * 86400000).toISOString(),
    reviewDueAt: new Date(Date.now() + 7 * 86400000).toISOString(),
  };
  const intent = (staff = manager) => ({
    action: "create",
    operationKey: randomUUID(),
    expectedActorID: staff.id,
    teamID: team.id,
    expectedRevision: 0,
    reason: "Fictional capability maintenance",
    draft,
  });
  const denied = async (fn: () => Promise<unknown>, status: number) => {
    const before = await databaseFingerprints(db);
    await assert.rejects(fn, (e: unknown) => (e as { status: number }).status === status);
    assert.deepEqual(await databaseFingerprints(db), before, "denial preserves all rows");
  };
  await denied(() => command(p, undefined as unknown as CrmActor, intent()), 403);
  for (const staff of [operator, editor, reviewer])
    await denied(() => command(p, actor(staff), intent(staff)), 403);
  await denied(() => command(p, { ...actor(manager), collection: "customers" }, intent()), 403);
  await denied(() => command(p, actor(outsider), intent(outsider)), 404);
  await denied(
    () => command(p, actor(manager), { ...intent(), draft: { ...draft, checkedBy: manager.id } }),
    400,
  );
  const first = intent();
  const created = await command(p, actor(manager), first);
  assert.deepEqual(Object.keys(created).sort(), ["id", "operationKey", "replayed", "revision"]);
  assert.equal(created.revision, 1);
  assert.equal(created.replayed, false);
  const foreignCapability = await command(p, actor(admin), {
    ...intent(admin),
    teamID: foreign.id,
    draft: { ...draft, staff: outsider.id, owner: outsider.id },
  });
  await denied(
    () =>
      command(p, actor(manager), {
        ...intent(),
        draft: { ...draft, backup: foreignCapability.id },
      }),
    404,
  );
  await denied(
    () => command(p, actor(manager), { ...intent(), draft: { ...draft, backup: created.id } }),
    409,
  );
  const load = () => p.findByID({ collection: "provider-capabilities", id: created.id, depth: 0 });
  assert.equal((await load()).reviewState, "draft");
  assert.equal((await load()).accepting, "paused");
  const beforeReplay = await databaseFingerprints(db);
  assert.deepEqual(await command(p, actor(manager), first), { ...created, replayed: true });
  assert.deepEqual(await databaseFingerprints(db), beforeReplay);
  await denied(() => command(p, actor(manager), { ...first, reason: "Different intention" }), 409);
  await denied(() => command(p, actor(admin), first), 403);
  const action = (name: string, revision: number) => ({
    action: name,
    operationKey: randomUUID(),
    expectedActorID: manager.id,
    teamID: team.id,
    id: created.id,
    expectedRevision: revision,
    reason: "Fictional reason",
  });
  const verifiedIntent = action("verify", 1);
  const verified = await command(p, actor(manager), verifiedIntent);
  assert.equal(verified.revision, 2);
  assert.equal((await load()).reviewState, "verified");
  assert.equal((await load()).checkedBy, manager.id);
  assert.equal((await load()).accepting, "open");
  const paused = await command(p, actor(manager), action("pause", 2));
  assert.equal(paused.revision, 3);
  assert.equal((await load()).reviewState, "verified");
  await denied(() => command(p, actor(manager), action("pause", 3)), 409);
  const revised = await command(p, actor(manager), {
    ...action("revise", 3),
    draft: { ...draft, qualificationBasis: "New fictional evidence" },
  });
  assert.equal(revised.revision, 4);
  assert.equal((await load()).checkedBy, null);
  assert.equal((await load()).checkedAt, null);
  const partialDraft = Object.fromEntries(
    Object.entries(draft).filter(
      ([key]) =>
        ![
          "qualificationBasis",
          "validFrom",
          "validUntil",
          "reviewDueAt",
          "backup",
          "provider",
        ].includes(key),
    ),
  );
  await denied(
    () => command(p, actor(manager), { ...action("revise", 4), draft: partialDraft }),
    400,
  );
  const oldVersionSnapshot = await databaseFingerprints(db);
  assert.deepEqual(await command(p, actor(manager), verifiedIntent), {
    ...verified,
    replayed: true,
  });
  assert.equal((await load()).revision, 4);
  assert.deepEqual(await databaseFingerprints(db), oldVersionSnapshot);
  const rejected = await command(p, actor(manager), action("reject", 4));
  assert.equal(rejected.revision, 5);
  assert.equal((await load()).reviewState, "rejected");
  await denied(() => command(p, actor(manager), action("verify", 5)), 409);
  await denied(
    () =>
      command(p, actor(manager), {
        ...action("revise", 5),
        draft: { ...draft, staff: manager.id },
      }),
    409,
  );
  await denied(
    () => command(p, actor(outsider), { ...action("pause", 5), expectedActorID: outsider.id }),
    404,
  );
  await denied(() => command(p, actor(manager), { ...action("pause", 5), id: 2147483647 }), 404);
  const concurrent = intent();
  const results = await Promise.all([
    command(p, actor(manager), concurrent),
    command(p, actor(manager), concurrent),
  ]);
  assert.equal(results[0].id, results[1].id);
  assert.equal(results.filter((v) => v.replayed).length, 1);
  const self = await command(p, actor(manager), {
    ...intent(),
    draft: { ...draft, staff: manager.id },
  });
  await denied(() => command(p, actor(manager), { ...action("verify", 1), id: self.id }), 403);
  const timed = await command(p, actor(manager), {
    ...intent(),
    draft: { ...draft, validFrom: "2026-12-01T08:00:00.123+08:00" },
  });
  assert.equal(
    (await p.findByID({ collection: "provider-capabilities", id: timed.id, depth: 0 })).validFrom,
    "2026-12-01T00:00:00.123Z",
  );
  const snapshot = await databaseFingerprints(db);
  for (const statement of [
    "UPDATE capability_operations SET action=action",
    "DELETE FROM capability_operations",
    "TRUNCATE capability_operations",
  ]) {
    await assert.rejects(
      () => db.query(statement),
      (e: unknown) => (e as { code: string }).code === "23514",
    );
  }
  assert.deepEqual(await databaseFingerprints(db), snapshot);
  await (
    await import("../helpers/capability-command-extra")
  ).capabilityExtra(
    p,
    db,
    [admin, manager, operator, editor, reviewer, outsider],
    team.id,
    operator.id,
  );
  await (
    await import("../helpers/capability-command-races")
  ).capabilityRaces(p, db, admin, manager, operator, team.id, foreign.id, password);
  await (
    await import("../helpers/capability-command-review")
  ).capabilityDepth(p, manager, operator.id, team.id);
  await (
    await import("../helpers/capability-command-review")
  ).capabilityDeferredCommit(p, db, manager, operator.id, team.id);
  await finishMigration();
  console.log(
    "PASS capability real PG current authorization, five actions, immutable intent, historical replay, no partial denial and milliseconds",
  );
} finally {
  await payload?.destroy();
  await db.end();
}
process.exit(0);

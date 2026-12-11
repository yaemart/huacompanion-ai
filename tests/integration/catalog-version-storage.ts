import {
  up as evidenceUp,
  down as evidenceDown,
} from "../../src/migrations/20261209_140000_quote_v3_evidence";
import { up as lifecycleReasonUp } from "../../src/migrations/20261212_040000_quote_v3_lifecycle_reasons";
import {
  up as costStorageUp,
  down as costStorageDown,
} from "../../src/migrations/20261209_110000_quote_v3_cost_storage";
import {
  up as quoteStorageUp,
  down as quoteStorageDown,
} from "../../src/migrations/20261209_080026_quote_v3_public_storage";
import assert from "node:assert/strict";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import type { MigrateUpArgs } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { versionDraft, versionRecord } from "../helpers/version-storage-fixtures";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { capabilityFixture } from "../helpers/capability-fixtures";
assertCrmTarget(process.env.DATABASE_URL ?? "");
assert.equal(process.env.APP_ENV, "local");
assert.equal(process.env.HUA_CRM_ISOLATED, "true");
assert.equal(process.env.HUA_DEMO_SCHEMA_PUSH, "false");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let payload: Awaited<ReturnType<typeof import("payload").getPayload>> | undefined;
try {
  for (const table of ["catalog_price_versions", "catalog_cost_versions"])
    assert.ok(
      (await db.query("SELECT to_regclass($1) AS name", ["public." + table])).rows[0].name,
      "version storage migration must create " + table,
    );
  const { up, down } = await import("../../src/migrations/20261205_090000_catalog_versions");
  const { normalizeVersionRecord: normalize } =
    await import("../../src/lib/catalog-version-storage");
  const { versionStorageToken } = await import("../../src/cms/catalog-pricing/versions");
  const { providerCapabilityCommand } = await import("../../src/server/catalog/capabilities");
  const { getPayload } = await import("payload");
  const p = (payload = await getPayload({
    config: (await import("../../src/payload.config")).default,
  }));
  const team = await p.create({ collection: "teams", data: { name: "Fictional version team" } });
  const password = randomUUID();
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional version admin",
      email: `${randomUUID()}@example.invalid`,
      password,
      role: "admin",
      active: true,
      team: team.id,
    },
  });
  const staff = [];
  for (const role of ["manager", "operations", "editor", "reviewer"] as const)
    staff.push(
      await p.create({
        collection: "staff",
        user: admin,
        data: {
          name: `Fictional ${role}`,
          email: `${randomUUID()}@example.invalid`,
          password,
          role,
          active: true,
          team: team.id,
        },
      }),
    );
  const owner = staff[1];
  const foreign = await p.create({
    collection: "teams",
    data: { name: "Fictional foreign version team" },
  });
  staff.push(
    await p.create({
      collection: "staff",
      user: admin,
      data: {
        name: "Fictional foreign manager",
        email: `${randomUUID()}@example.invalid`,
        password,
        role: "manager",
        active: true,
        team: foreign.id,
      },
    }),
  );
  const cap = capabilityFixture();
  const { team: unusedTeam, checkedBy, checkedAt, reviewState, accepting, ...draft } = cap;
  void unusedTeam;
  void checkedBy;
  void checkedAt;
  void reviewState;
  void accepting;
  const original = {
    action: "create",
    expectedActorID: admin.id,
    teamID: team.id,
    operationKey: randomUUID(),
    expectedRevision: 0,
    reason: "Fictional PR203 receipt before version upgrade",
    draft: { ...draft, staff: owner.id, owner: owner.id, backup: null },
  };
  const receipt = await providerCapabilityCommand(p, { ...admin, collection: "staff" }, original);
  const args = { db: { execute: (sql: string) => db.query(sql) } } as unknown as MigrateUpArgs;
  const old = (await databaseFingerprints(db)).filter(
    (v) => !v.table.startsWith("catalog_") || !v.table.endsWith("_versions"),
  );
  const events = await import("../../src/migrations/20261205_110000_catalog_version_events");
  await evidenceDown(args);
  await costStorageDown(args);
  await quoteStorageDown(args);
  for (let i = 0; i < 2; i++) {
    await events.down(args);
    await down(args);
    await up(args);
    await events.up(args);
  }
  await quoteStorageUp(args);
  await costStorageUp(args);
  await evidenceUp(args);
  await lifecycleReasonUp(args);
  assert.deepEqual(await databaseFingerprints(db, old), old, "new tables preserve PR203 old rows");
  assert.deepEqual(
    await providerCapabilityCommand(p, { ...admin, collection: "staff" }, original),
    { ...receipt, replayed: true },
  );
  const context = { versionStorageToken };
  const slug = (kind: "price" | "cost") => `catalog-${kind}-versions` as const;
  const base = (kind: "price" | "cost") =>
    normalize(kind, {
      ...versionRecord(kind),
      owner: owner.id,
      definition: versionDraft(kind, team.id, owner.id, receipt.id),
    });
  const deny = async (run: () => Promise<unknown>, status?: number) => {
    const before = await databaseFingerprints(db);
    if (status)
      await assert.rejects(run, (e: unknown) => (e as { status: number }).status === status);
    else await assert.rejects(run);
    assert.deepEqual(
      await databaseFingerprints(db),
      before,
      "rejected operation leaves all tables unchanged",
    );
  };
  for (const kind of ["price", "cost"] as const) {
    const collection = slug(kind),
      data = base(kind);
    const config = p.collections[collection].config;
    assert.equal(config.endpoints, false);
    assert.equal(config.graphQL, false);
    assert.equal(config.admin.hidden, true);
    const row = await p.create({ collection, data, context, depth: 0 });
    const loaded = await p.findByID({ collection, id: row.id, depth: 0 });
    for (const [key, value] of Object.entries(data))
      assert.deepEqual(Reflect.get(loaded, key), value);
    assert.equal(loaded.validFrom, "2027-01-01T00:00:00.123Z");
    assert.equal(loaded.validUntil, "2027-02-01T00:00:00.456Z");
    if (kind === "price")
      for (const key of ["scenarioKey", "staff", "provider", "capability", "costVersion"])
        assert.equal(key in loaded, false);
    const before = await databaseFingerprints(db);
    for (const user of [null, admin, ...staff]) {
      const options = { collection, user, overrideAccess: false };
      for (const run of [
        () => p.find(options),
        () => p.count(options),
        () => p.findByID({ ...options, id: row.id, depth: 3 }),
        () => p.findByID({ ...options, id: 2147483647 }),
        () => p.findVersions(options),
        () => p.create({ ...options, data }),
        () => p.update({ ...options, id: row.id, data: { revision: 2 } }),
        () => p.delete({ ...options, id: row.id }),
      ])
        await assert.rejects(run, (e: unknown) =>
          [403, 404].includes((e as { status: number }).status),
        );
    }
    assert.deepEqual(await databaseFingerprints(db), before);
    await deny(() => p.create({ collection, data }), 503);
    await deny(
      () =>
        p.create({
          collection,
          data,
          context: { versionStorageToken: Symbol("catalog-version-storage") },
        }),
      503,
    );
    await deny(() => p.update({ collection, id: row.id, data: { revision: 2 } }), 503);
    await deny(() => p.delete({ collection, id: row.id, context }), 403);
    await deny(() => p.create({ collection, data, context }));
    await deny(
      () => p.create({ collection, data: { ...data, version: 2, team: 2147483647 }, context }),
      400,
    );
    await deny(() =>
      p.create({ collection, data: { ...data, version: 2, owner: 2147483647 }, context }),
    );
    await deny(
      () =>
        p.update({ collection, id: row.id, data: { revision: 2, state: "effective" }, context }),
      400,
    );
    const review = await p.update({
      collection,
      id: row.id,
      data: { revision: 2, state: "review" },
      context,
      depth: 0,
    });
    await deny(
      () =>
        p.update({
          collection,
          id: row.id,
          data: {
            revision: 3,
            state: "effective",
            reviewedBy: owner.id,
            reviewedAt: "2026-12-05T00:00:00.123Z",
            reviewReason: "Fictional",
          },
          context,
        }),
      400,
    );
    const effective = await p.update({
      collection,
      id: row.id,
      data: {
        revision: 3,
        state: "effective",
        reviewedBy: admin.id,
        reviewedAt: "2026-12-05T00:00:00.123Z",
        reviewReason: "Fictional approval",
      },
      context,
      depth: 0,
    });
    assert.deepEqual(review.definition, effective.definition);
    await deny(
      () =>
        p.update({
          collection,
          id: row.id,
          data: { revision: 4, definition: { ...data.definition, currency: "USD" } },
          context,
        }),
      400,
    );
    const table = `catalog_${kind}_versions`;
    const keys = (
      await db.query(
        "SELECT confdeltype FROM pg_constraint WHERE conrelid=$1::regclass AND contype='f'",
        [table],
      )
    ).rows;
    assert.equal(keys.length, kind === "price" ? 3 : 6);
    assert.ok(keys.every((key) => key.confdeltype === "r"));
    for (const sql of [
      `UPDATE ${table} SET revision=4,definition=definition-'kind' WHERE id=${row.id}`,
      `UPDATE ${table} SET revision=4,review_reason='Changed' WHERE id=${row.id}`,
      `UPDATE ${table} SET revision=4,state='draft',reviewed_by_id=NULL,reviewed_at=NULL,review_reason=NULL WHERE id=${row.id}`,
      `DELETE FROM ${table} WHERE id=${row.id}`,
      `TRUNCATE ${table}`,
      `DELETE FROM staff WHERE id=${admin.id}`,
    ])
      await deny(() => db.query(sql));
    const retired = await p.update({
      collection,
      id: row.id,
      data: { state: "retired", revision: 4, retireReason: "Fictional retirement" },
      context,
      depth: 0,
    });
    assert.equal(retired.reviewReason, effective.reviewReason);
    assert.equal(retired.reviewedAt, effective.reviewedAt);
    await deny(() => p.update({ collection, id: row.id, data: { revision: 5 }, context }), 400);
    await deny(() => down(args));
    const concurrency = await Promise.allSettled(
      [1, 2].map(() => p.create({ collection, data: { ...data, version: 2 }, context, depth: 0 })),
    );
    assert.equal(concurrency.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(
      await p.count({ collection, where: { version: { equals: 2 } } }).then((r) => r.totalDocs),
      1,
    );
  }
  await (
    await import("../helpers/version-storage-negative")
  ).versionStorageNegative(p, db, { team: team.id, owner: owner.id, capability: receipt.id });
  await (
    await import("../helpers/version-storage-review")
  ).reviewDrafts(p, db, {
    team: team.id,
    owner: owner.id,
    capability: receipt.id,
    admin: admin.id,
  });
  await (
    await import("../helpers/version-storage-review")
  ).reviewNumbers(p, db, {
    team: team.id,
    owner: owner.id,
    capability: receipt.id,
    admin: admin.id,
  });
  await (
    await import("../helpers/version-storage-review")
  ).reviewIdentity(p, db, {
    team: team.id,
    owner: owner.id,
    capability: receipt.id,
    admin: admin.id,
  });
  await (
    await import("../helpers/version-storage-review")
  ).reviewReasons(p, db, {
    team: team.id,
    owner: owner.id,
    capability: receipt.id,
    admin: admin.id,
  });
  const fingerprint = await databaseFingerprints(db);
  execFileSync(process.execPath, ["node_modules/payload/bin.js", "migrate"], {
    env: { ...process.env, APP_ENV: "migration-test" },
    stdio: "pipe",
    timeout: 120000,
  });
  assert.deepEqual(await databaseFingerprints(db), fingerprint);
  console.log(
    "PASS catalog version storage: native PG lifecycle, isolation, FK, unique concurrency, immutable history, upgrade and original capability receipt",
  );
} finally {
  await payload?.destroy();
  await db.end();
}
process.exit(0);

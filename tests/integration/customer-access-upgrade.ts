import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, writeFile, readFile, readdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import pg from "pg";
import sharp from "sharp";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import {
  assertRestoreRunner,
  preAccessMigrations,
  verifyMigrationRegistry,
  captureCrmAccessRestore,
  restoreCrmAccess,
} from "../../scripts/lib/customer-access-restore.mjs";
import {
  migrationRows,
  originalMigrationsUnchanged,
  sameDatabaseState,
} from "../helpers/customer-access-upgrade-state";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { guardRefused, redirectedParentRefused } from "../helpers/customer-access-upgrade-guard";

const { sourceURL, runID } = await assertRestoreRunner({ emptySource: true });
const source = new pg.Client({ connectionString: sourceURL });
await source.connect();
const existing = await source.query("SELECT tablename FROM pg_tables WHERE schemaname='public'");
assert.equal(
  existing.rowCount,
  0,
  "old snapshot must start from an empty parent-owned source, not full schema/down",
);
const probe = (overrides: Record<string, string> = {}, args: string[] = [], cwd?: string) =>
  spawnSync(
    process.execPath,
    [
      "--import",
      import.meta.resolve("tsx"),
      resolve("tests/helpers/customer-access-restore-probe.ts"),
      ...args,
    ],
    { env: { ...process.env, ...overrides }, cwd, timeout: 10000, encoding: "utf8" },
  );
for (const [overrides, reason] of [
  [{ HUA_CRM_ISOLATED: "false" }, /Parent restore runner/],
  [{ HUA_CRM_RESTORE_RUN_ID: "" }, /Parent restore runner/],
  [{ HUA_CRM_RESTORE_RUN_ID: randomUUID().replaceAll("-", "") }, /run ownership/],
] as const) {
  guardRefused(probe(overrides), reason);
  assert.equal(
    (await source.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rowCount,
    0,
  );
}
await redirectedParentRefused(probe);
await source.query("CREATE TYPE d4b_sentinel AS ENUM ('keep')");
guardRefused(probe(), /not empty/);
assert.equal(
  (await source.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rowCount,
  0,
);
assert.equal(
  (await source.query("SELECT enumlabel FROM pg_enum WHERE enumtypid='d4b_sentinel'::regtype"))
    .rows[0].enumlabel,
  "keep",
);
await source.query("DROP TYPE d4b_sentinel");
const { migrations } = await import("../../src/migrations");
verifyMigrationRegistry(migrations, await readdir(resolve("src/migrations")));
const prefix = preAccessMigrations(migrations);
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
const pool = (p.db as unknown as PostgresAdapter).pool;
const maintenance = new URL(sourceURL),
  targetURL = new URL(sourceURL);
maintenance.pathname = "/postgres";
targetURL.pathname = "/hua_crm_test_" + randomUUID().replaceAll("-", "");
const owner = new pg.Client({ connectionString: maintenance.toString() });
const target = new pg.Client({ connectionString: targetURL.toString() });
const root = resolve(".local/crm-access-restore-" + runID);
let created = false;
const privateTables = [
  "customer_business_grants",
  "customer_grant_sources",
  "customer_access_cutovers",
  "customer_access_receipts",
];
async function schema(db: pg.Client, present: boolean) {
  for (const table of privateTables)
    assert.equal(
      (await db.query("SELECT to_regclass($1) AS name", ["public." + table])).rows[0].name,
      present ? table : null,
    );
  for (const table of ["workflow_events", "workflow_customer_notifications"])
    assert.equal(
      Number(
        (
          await db.query(
            "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND column_name='service_case_id'",
            [table],
          )
        ).rows[0].count,
      ),
      present ? 1 : 0,
    );
}
try {
  await p.db.migrate({
    migrations: prefix.map((m) => ({
      name: m.name,
      up: (args: unknown) => m.up(args as Parameters<typeof m.up>[0]),
      down: (args: unknown) => m.down(args as Parameters<typeof m.down>[0]),
    })),
  });
  await schema(source, false);
  assert.deepEqual(
    (await source.query("SELECT name FROM payload_migrations ORDER BY name")).rows.map(
      (r) => r.name,
    ),
    prefix.map((m) => m.name),
  );
  console.log(
    "PASS D4b actual " +
      prefix.length +
      "-migration pre-A1 source, four private tables and notification target columns absent",
  );
  const f = await (await import("../helpers/customer-access-old-fixture")).oldAccessFixture(p);
  const oldSource = await databaseFingerprints(pool);
  guardRefused(probe(), /not empty/);
  assert.deepEqual(await databaseFingerprints(pool), oldSource);
  console.log(
    "PASS D4b missing/forged parent and populated source rejected before Payload with zero writes",
  );
  await mkdir(resolve(".local"), { recursive: true, mode: 0o700 });
  await mkdir(root, { mode: 0o700 });
  await mkdir(join(root, "source-media"), { mode: 0o700 });
  const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: "#864" } })
    .webp()
    .toBuffer();
  const filename = randomUUID() + ".webp";
  await writeFile(join(root, "source-media", filename), bytes, { mode: 0o600, flag: "wx" });
  const media = await p.create({
    collection: "content-media",
    data: {
      filename,
      alt: "Fictional old private image",
      rights: "Generated fixture",
      size: bytes.length,
      uploadedBy: f.adminID,
    },
  });
  const before = await databaseFingerprints(pool);
  const oldMigrations = await migrationRows(source);
  await owner.connect();
  await owner.query(`CREATE DATABASE "${targetURL.pathname.slice(1)}"`);
  created = true;
  await owner.query(
    `COMMENT ON DATABASE "${targetURL.pathname.slice(1)}" IS 'hua-crm-restore:${runID}'`,
  );
  await target.connect();
  const emptyTarget = await databaseFingerprints(target);
  guardRefused(
    probe(
      {
        DATABASE_URL: targetURL.toString(),
        HUA_CRM_RESTORE_SOURCE_DB: new URL(sourceURL).pathname.slice(1),
      },
      ["--write-db"],
    ),
    /source binding/,
  );
  assert.deepEqual(await databaseFingerprints(target), emptyTarget);
  assert.deepEqual(await databaseFingerprints(pool), before);

  const input = { sourceURL, targetURL: targetURL.toString(), root, runID };
  const proof = await captureCrmAccessRestore(input);
  await restoreCrmAccess(input, proof);
  await schema(target, false);
  assert.deepEqual(await databaseFingerprints(target), before);
  const archiveFiles = [
    "archive/database.dump",
    "archive/manifest.json",
    "archive/media/" + filename,
  ];
  const archiveHashes = await Promise.all(
    archiveFiles.map(async (path) =>
      createHash("sha256")
        .update(await readFile(join(root, path)))
        .digest("hex"),
    ),
  );
  console.log(
    "PASS D4b paired restored target is still pre-A1, all tables/media matched before migration",
  );
  const old = before.filter((t) => t.table !== "payload_migrations");
  const file = join(root, "upgrade.json");
  await writeFile(
    file,
    JSON.stringify({
      ...f,
      filename,
      mediaID: media.id,
      mediaHash: createHash("sha256").update(bytes).digest("hex"),
      targetName: targetURL.pathname.slice(1),
    }),
    { mode: 0o600, flag: "wx" },
  );
  const child = (mode: string) =>
    spawnSync(
      process.execPath,
      ["--import", "tsx", "tests/helpers/customer-access-upgrade-child.ts", mode, file],
      {
        env: { ...process.env, DATABASE_URL: targetURL.toString() },
        timeout: 120000,
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
      },
    );
  const failed = child("fail-a1");
  assert.notEqual(failed.status, 0, "A1 failure must not report success");
  assert.match(failed.stdout + failed.stderr, /division by zero/);
  await schema(target, false);
  assert.deepEqual(await databaseFingerprints(target), before);
  console.log(
    "PASS D4b real A1 division-by-zero rolls back schema and migration record without old row changes",
  );
  const failedLater = child("fail-notifications");
  assert.notEqual(failedLater.status, 0);
  assert.match(failedLater.stdout + failedLater.stderr, /division by zero/);
  assert.deepEqual(await databaseFingerprints(target, old), old);
  await originalMigrationsUnchanged(target, oldMigrations);
  for (const table of privateTables)
    assert.equal(Number((await target.query(`SELECT count(*) FROM ${table}`)).rows[0].count), 0);
  for (const table of ["workflow_events", "workflow_customer_notifications"])
    assert.equal(
      (
        await target.query(
          "SELECT column_name FROM information_schema.columns WHERE table_name=$1 AND column_name='service_case_id'",
          [table],
        )
      ).rowCount,
      0,
    );
  assert.deepEqual(
    (await target.query("SELECT name FROM payload_migrations ORDER BY name")).rows.map(
      (r) => r.name,
    ),
    [...prefix.map((m) => m.name), "20261129_100000_customer_business_access"],
  );
  console.log(
    "PASS D4b real notification migration failure preserves committed empty A1 tables and rolls back scoped columns",
  );
  const upgraded = child("migrate");
  assert.equal(upgraded.status, 0, upgraded.stdout + upgraded.stderr);
  await schema(target, true);
  assert.deepEqual(await databaseFingerprints(target, old), old);
  await originalMigrationsUnchanged(target, oldMigrations);
  assert.deepEqual(
    (await target.query("SELECT name FROM payload_migrations ORDER BY name")).rows.map(
      (r) => r.name,
    ),
    migrations.map((m) => m.name),
  );
  console.log(
    "PASS D4b full registered migrations preserve every old column/ID/history and do not convert accounts",
  );
  await target.query("BEGIN");
  try {
    await target.query("UPDATE payload_migrations SET batch=batch+100 WHERE id=$1", [
      oldMigrations[0].id,
    ]);
    await assert.rejects(() => originalMigrationsUnchanged(target, oldMigrations));
  } finally {
    await target.query("ROLLBACK");
  }
  await originalMigrationsUnchanged(target, oldMigrations);
  const controls: string[] = [];
  const logicalBeforeControls = await databaseFingerprints(target);
  const physicalBeforeUpdate = await sameDatabaseState(target);
  await target.query("BEGIN");
  try {
    await target.query("UPDATE service_cases SET title=title WHERE id=$1", [f.c]);
    assert.deepEqual(await databaseFingerprints(target), logicalBeforeControls);
    try {
      assert.notDeepEqual(await sameDatabaseState(target), physicalBeforeUpdate);
    } catch {
      controls.push("same-value UPDATE was invisible");
    }
  } finally {
    await target.query("ROLLBACK");
  }
  const sequence = (
    await target.query("SELECT last_value::text AS value,is_called FROM customer_accounts_id_seq")
  ).rows[0];
  const physicalBeforeSequence = await sameDatabaseState(target);
  try {
    await target.query("SELECT nextval('customer_accounts_id_seq')");
    assert.deepEqual(await databaseFingerprints(target), logicalBeforeControls);
    try {
      assert.notDeepEqual(await sameDatabaseState(target), physicalBeforeSequence);
    } catch {
      controls.push("sequence advance was invisible");
    }
  } finally {
    await target.query("SELECT setval('customer_accounts_id_seq',$1::bigint,$2::boolean)", [
      sequence.value,
      sequence.is_called,
    ]);
  }
  assert.deepEqual(controls, []);
  console.log(
    "PASS D4b review old migration rows include id/batch/timestamps; same-value UPDATE and sequence-only writes are detected",
  );
  const upgradedBefore = await databaseFingerprints(target);
  const physicalBefore = await sameDatabaseState(target);
  const again = child("migrate");
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.deepEqual(await databaseFingerprints(target), upgradedBefore);
  assert.deepEqual(await sameDatabaseState(target), physicalBefore);
  const read = child("read");
  assert.equal(read.status, 0, read.stdout + read.stderr);
  assert.deepEqual(await databaseFingerprints(target), upgradedBefore);
  assert.deepEqual(await sameDatabaseState(target), physicalBefore);
  assert.deepEqual(await databaseFingerprints(pool), before);
  await schema(source, false);
  assert.deepEqual(await readFile(join(root, "restored-media", filename)), bytes);
  assert.deepEqual(
    await Promise.all(
      archiveFiles.map(async (path) =>
        createHash("sha256")
          .update(await readFile(join(root, path)))
          .digest("hex"),
      ),
    ),
    archiveHashes,
  );
  assert.deepEqual(await readFile(join(root, "source-media", filename)), bytes);
  console.log(
    "PASS D4b repeat migrations and fresh legacy original-key/outsider/private-image reads produce zero writes; old source/archive intact",
  );
  for (const table of privateTables)
    assert.equal(Number((await target.query(`SELECT count(*) FROM ${table}`)).rows[0].count), 0);
  assert.equal(
    (await target.query("SELECT service_case_id FROM workflow_customer_notifications")).rows[0]
      .service_case_id,
    null,
  );
  assert.equal(
    (await target.query("SELECT service_case_id FROM workflow_events")).rows[0].service_case_id,
    null,
  );
  console.log(
    "PASS D4b pre-A1 snapshot paired restore, real migration rollback/retry, old-column fingerprints, IDs/history/access, fresh process and no implicit cutover",
  );
} finally {
  await target.end();
  if (created) await owner.query(`DROP DATABASE "${targetURL.pathname.slice(1)}" WITH (FORCE)`);
  await owner.end();
  await source.end();
  await p.destroy();
}
process.exit(0);

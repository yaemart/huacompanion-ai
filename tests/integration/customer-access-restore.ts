import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, writeFile, readFile, rename, symlink, unlink, stat } from "node:fs/promises";
import { resolve, join } from "node:path";
import { execFileSync } from "node:child_process";
import pg from "pg";
import sharp from "sharp";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import {
  captureCrmAccessRestore,
  restoreCrmAccess,
} from "../../scripts/lib/customer-access-restore.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { legacyFixture } from "../helpers/customer-legacy-races";
import {
  businessCustomer,
  businessCase,
  businessGrant,
} from "../helpers/customer-business-fixture";
const guardedSource = assertCrmTarget(process.env.DATABASE_URL ?? "");
const runID = process.env.HUA_CRM_RESTORE_RUN_ID ?? "";
if (process.env.HUA_CRM_ISOLATED !== "true" || !/^[a-f0-9]{32}$/.test(runID))
  throw Error("Parent restore runner required");
const entry = new pg.Client({ connectionString: guardedSource.toString() });
try {
  await entry.connect();
  const identity = (
    await entry.query(
      "SELECT current_user AS role,current_setting('data_directory') AS directory," +
        "current_setting('server_version_num')::int AS version,shobj_description(oid,'pg_database') AS owner " +
        "FROM pg_database WHERE datname=current_database()",
    )
  ).rows[0];
  const { realpath } = await import("node:fs/promises");
  const directory = process.env.CRM_CLUSTER_ROOT;
  if (
    !directory ||
    (directory !== "/var/lib/postgresql/data" &&
      (await realpath(directory)) !== (await realpath(".local/crm/pgdata"))) ||
    identity?.directory !== directory ||
    identity.role !== "crm_owner" ||
    identity.version < 150000 ||
    identity.version >= 160000 ||
    identity.owner !== "hua-crm-restore:" + runID
  )
    throw Error("Parent restore ownership rejected");
} finally {
  await entry.end();
}
await mkdir(resolve(".local"), { mode: 0o700, recursive: true });
const parentPath = resolve(".local");
const fs = await import("node:fs/promises");
const parent = await fs.lstat(parentPath);
if (
  !parent.isDirectory() ||
  parent.uid !== process.getuid?.() ||
  (await fs.realpath(parentPath)) !== parentPath
)
  throw Error("Restore parent path rejected");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
if (process.env.HUA_CRM_ISOLATED === "true") {
  const original = await databaseFingerprints((p.db as unknown as PostgresAdapter).pool);
  const sourcePool = (p.db as unknown as PostgresAdapter).pool;
  const marker = (
    await sourcePool.query(
      "SELECT shobj_description(oid,'pg_database') AS value FROM pg_database WHERE datname=current_database()",
    )
  ).rows[0].value;
  for (const rejectedEnv of [
    { ...process.env, HUA_CRM_ISOLATED: "false" },
    { ...process.env, HUA_CRM_RESTORE_RUN_ID: undefined },
    { ...process.env, HUA_CRM_RESTORE_RUN_ID: randomUUID().replaceAll("-", "") },
  ]) {
    const rejected = (await import("node:child_process")).spawnSync(
      process.execPath,
      ["--import", "tsx", "tests/integration/customer-access-restore.ts"],
      { env: rejectedEnv, timeout: 60000 },
    );
    assert.notEqual(rejected.status, 0);
    assert.deepEqual(
      await databaseFingerprints((p.db as unknown as PostgresAdapter).pool),
      original,
      "unowned direct entry must reject before changing any source rows",
    );
    assert.equal(
      (
        await sourcePool.query(
          "SELECT shobj_description(oid,'pg_database') AS value FROM pg_database WHERE datname=current_database()",
        )
      ).rows[0].value,
      marker,
    );
  }
}
const sourceURL = process.env.DATABASE_URL!;
const source = new URL(sourceURL),
  target = new URL(sourceURL),
  maintenance = new URL(sourceURL);
target.pathname = "/hua_crm_test_" + randomUUID().replaceAll("-", "");
maintenance.pathname = "/postgres";
const owner = new pg.Client({ connectionString: maintenance.toString() });
const root = resolve(".local/crm-access-restore-" + runID);
const input = { sourceURL, targetURL: target.toString(), root, runID };
const pool = (p.db as unknown as PostgresAdapter).pool;
let created = false;
try {
  await owner.connect();
  await owner.query(`CREATE DATABASE "${target.pathname.slice(1)}"`);
  created = true;
  await owner.query(
    `COMMENT ON DATABASE "${target.pathname.slice(1)}" IS 'hua-crm-restore:${runID}'`,
  );
  await mkdir(root, { mode: 0o700 });
  await mkdir(join(root, "source-media"), { mode: 0o700 });
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional restore operator",
      email: randomUUID() + "@example.invalid",
      password: randomUUID(),
      role: "admin",
      active: true,
    },
  });
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  const legacy = await legacyFixture(p, admin);
  await (
    await import("../../src/server/business/service")
  ).confirmQuote(p, legacy.customer.identity, {
    action: "confirm",
    quote: legacy.quote.id,
    key: randomUUID(),
  });
  const native = await businessCustomer(p),
    outsider = await businessCustomer(p),
    f = await businessCase(p, admin);
  await businessGrant(p, admin, native.account.id, "service-case", f.c.id);
  const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: "#246" } })
    .webp()
    .toBuffer();
  const filename = randomUUID() + ".webp";
  await writeFile(join(root, "source-media", filename), bytes, { mode: 0o600, flag: "wx" });
  const media = await p.create({
    collection: "content-media",
    data: {
      filename,
      alt: "Fictional private restore image",
      rights: "Generated fixture",
      size: bytes.length,
      uploadedBy: admin.id,
    },
  });
  const before = await databaseFingerprints(pool);
  const empty = new pg.Client({ connectionString: target.toString() });
  await empty.connect();
  try {
    const originalEmpty = await databaseFingerprints(empty);
    async function denied(work: () => Promise<unknown>) {
      await assert.rejects(work);
      assert.deepEqual(await databaseFingerprints(pool), before);
      assert.deepEqual(await databaseFingerprints(empty), originalEmpty);
      assert.equal(
        await stat(join(root, "restored-media")).then(
          () => true,
          () => false,
        ),
        false,
      );
    }
    await owner.query(`COMMENT ON DATABASE "${target.pathname.slice(1)}" IS 'different-run'`);
    await denied(() => captureCrmAccessRestore(input));
    await owner.query(
      `COMMENT ON DATABASE "${target.pathname.slice(1)}" IS 'hua-crm-restore:${runID}'`,
    );
    // Real concurrent connection changes A→B→A around the dump. Inventory and dump must
    // use one exported snapshot rather than trusting matching before/after inventories.
    const foreign = root + "-foreign";
    await mkdir(foreign, { mode: 0o700 });
    await mkdir(join(foreign, "source-media"), { mode: 0o700 });
    await writeFile(join(foreign, "source-media", filename), bytes, { mode: 0o600 });
    const nativeQuery = pg.Client.prototype.query;
    let phase = 0,
      moved = false;
    pg.Client.prototype.query = new Proxy(nativeQuery, {
      apply(fn, client, args) {
        if (
          client.database === source.pathname.slice(1) &&
          typeof args[0] === "string" &&
          args[0].startsWith("SELECT current_user AS role") &&
          !moved
        ) {
          moved = true;
          return Promise.resolve(Reflect.apply(fn, client, args)).then((rows) => {
            input.root = foreign;
            return rows;
          });
        }
        if (
          client.database === source.pathname.slice(1) &&
          args[0] === "SET timezone TO 'UTC'" &&
          phase === 1
        ) {
          phase = 2;
          return pool
            .query("UPDATE service_cases SET title=$1 WHERE id=$2", [legacy.c.title, legacy.c.id])
            .then(() => Reflect.apply(fn, client, args));
        }
        const result = Reflect.apply(fn, client, args);
        if (
          client.database === source.pathname.slice(1) &&
          args[0] === "SELECT filename FROM content_media" &&
          phase === 0
        ) {
          phase = 1;
          return Promise.resolve(result).then(async (rows) => {
            await pool.query(
              "UPDATE service_cases SET title='Concurrent fixture revision' WHERE id=$1",
              [legacy.c.id],
            );
            assert.equal(
              (await pool.query("SELECT title FROM service_cases WHERE id=$1", [legacy.c.id]))
                .rows[0].title,
              "Concurrent fixture revision",
            );
            return rows;
          });
        }
        return result;
      },
    });
    let proof;
    try {
      proof = await captureCrmAccessRestore(input);
    } finally {
      pg.Client.prototype.query = nativeQuery;
      input.root = root;
    }
    assert.equal(moved, true);
    assert.equal(
      await stat(join(foreign, "archive")).then(
        () => true,
        () => false,
      ),
      false,
      "changing caller input during validation must not redirect capture outside its owned root",
    );
    assert.equal(phase, 2);
    assert.deepEqual(await databaseFingerprints(pool), before);
    await owner.query(`COMMENT ON DATABASE "${target.pathname.slice(1)}" IS 'different-run'`);
    await denied(() => restoreCrmAccess(input, proof));
    await owner.query(
      `COMMENT ON DATABASE "${target.pathname.slice(1)}" IS 'hua-crm-restore:${runID}'`,
    );
    assert.equal(Object.isFrozen(proof), true);
    const archive = join(root, "archive"),
      file = join(archive, "media", filename);
    await rename(archive, join(root, "original-archive"));
    await symlink(join(root, "original-archive"), archive);
    await denied(() => restoreCrmAccess(input, proof));
    await unlink(archive);
    await rename(join(root, "original-archive"), archive);
    const saved = await readFile(file);
    await rename(file, join(root, "missing-media.webp"));
    await denied(() => restoreCrmAccess(input, proof));
    await rename(join(root, "missing-media.webp"), file);
    await writeFile(file, Buffer.alloc(saved.length));
    await denied(() => restoreCrmAccess(input, proof));
    await writeFile(file, saved);
    const dumpPath = join(archive, "database.dump"),
      dump = await readFile(dumpPath);
    await writeFile(dumpPath, Buffer.alloc(dump.length));
    await denied(() => restoreCrmAccess(input, proof));
    await writeFile(dumpPath, dump);
    const manifestPath = join(archive, "manifest.json"),
      manifest = await readFile(manifestPath);
    const modified = JSON.parse(manifest.toString());
    modified.note = "tampered-but-still-consistent";
    await writeFile(manifestPath, JSON.stringify(modified));
    await denied(() => restoreCrmAccess(input, proof));
    await denied(() =>
      restoreCrmAccess(input, {
        manifestHash: createHash("sha256").update(JSON.stringify(modified)).digest("hex"),
      }),
    );
    await writeFile(manifestPath, manifest);
    await rename(file, join(root, "saved-media.webp"));
    await symlink(join(root, "source-media", filename), file);
    await denied(() => restoreCrmAccess(input, proof));
    await unlink(file);
    await rename(join(root, "saved-media.webp"), file);
    await writeFile(join(archive, "media", randomUUID() + ".webp"), bytes);
    await denied(() => restoreCrmAccess(input, proof));
    const names = (await import("node:fs/promises")).readdir;
    for (const name of await names(join(archive, "media")))
      if (name !== filename) await unlink(join(archive, "media", name));
    // A populated destination is never overwritten, including when its run ownership is valid.
    await empty.query("CREATE TABLE restore_sentinel (value text)");
    await empty.query("INSERT INTO restore_sentinel VALUES ('keep me')");
    const populated = await databaseFingerprints(empty);
    await assert.rejects(() => restoreCrmAccess(input, proof));
    assert.deepEqual(await databaseFingerprints(empty), populated);
    await empty.query("DROP TABLE restore_sentinel");
    assert.deepEqual(await databaseFingerprints(empty), originalEmpty);
    const pendingRestore = restoreCrmAccess(input, proof);
    input.root = foreign;
    let result;
    try {
      result = await pendingRestore;
    } finally {
      input.root = root;
    }
    assert.match(result.inventoryHash, /^[a-f0-9]{64}$/);
    assert.deepEqual(await databaseFingerprints(empty), before);
    assert.deepEqual(await databaseFingerprints(pool), before);
    assert.deepEqual(await readFile(join(root, "source-media", filename)), bytes);
    assert.deepEqual(await readFile(join(root, "restored-media", filename)), bytes);
    assert.equal((await stat(join(root, "archive", "manifest.json"))).mode & 0o077, 0);
    const verification = join(root, "verify.json");
    await writeFile(
      verification,
      JSON.stringify({
        legacy: legacy.customer.identity,
        native: native.identity,
        outsider: outsider.identity,
        legacyCase: legacy.c.id,
        legacyQuote: legacy.quote.id,
        nativeCase: f.c.id,
        nativeQuote: f.quote.id,
        nativeVersion: f.quote.updatedAt,
        mediaID: media.id,
        filename,
        root,
        adminID: admin.id,
        mediaHash: createHash("sha256").update(bytes).digest("hex"),
        targetName: target.pathname.slice(1),
      }),
      { mode: 0o600, flag: "wx" },
    );
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/helpers/customer-access-restored-read.ts", verification],
      {
        env: { ...process.env, DATABASE_URL: target.toString() },
        stdio: "inherit",
        timeout: 120000,
      },
    );
    assert.deepEqual(await databaseFingerprints(empty), before);
    assert.deepEqual(await databaseFingerprints(pool), before);
    const next = await empty.query("SELECT nextval('customer_accounts_id_seq')::int AS value");
    assert.ok(next.rows[0].value > outsider.account.id);
    await assert.rejects(() => restoreCrmAccess(input, proof));
    await (
      await import("../helpers/customer-access-restore-review")
    ).restoreReviewCases(sourceURL, filename, bytes);
    console.log(
      "PASS D4a actual PG15 paired restore, zero-write refusals, full-table and media equality, fresh-process scoped history, sequence and no release",
    );
  } finally {
    await empty.end();
  }
} finally {
  if (created) await owner.query(`DROP DATABASE "${target.pathname.slice(1)}" WITH (FORCE)`);
  await owner.end();
  await p.destroy();
}
process.exit(0);

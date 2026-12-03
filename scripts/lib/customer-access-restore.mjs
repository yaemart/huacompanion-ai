import { lstat, realpath, mkdir, writeFile, readdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import pg from "pg";
import { assertCrmTarget } from "./crm-test-target.mjs";
import {
  canonicalInventory,
  mediaInventory,
  privateRead,
  runPrivate,
} from "./trial-backup-bundle.mjs";
import { canonicalHash, sha256 } from "./trial-backup-config.mjs";
const proofs = new WeakMap();
const binding = (o) => JSON.stringify([o.sourceURL, o.targetURL, o.root, o.runID]);
/** @template {{name: string}} T
 * @param {T[]} all
 * @returns {T[]}
 */
export function preAccessMigrations(all) {
  const boundary = "20261129_100000_customer_business_access";
  const index = all.findIndex((m) => m.name === boundary);
  if (
    index < 1 ||
    all.some(
      (m, i) => !/^\d{8}_\d{6}_[a-z0-9_]+$/.test(m.name) || (i > 0 && m.name <= all[i - 1].name),
    )
  )
    throw Error("Old schema migration boundary rejected");
  return all.slice(0, index);
}
export function verifyMigrationRegistry(all, files) {
  const discovered = [...files]
    .sort()
    .filter((f) => (f.endsWith(".ts") || f.endsWith(".js")) && f !== "index.ts" && f !== "index.js")
    .map((f) => f.split(".")[0]);
  if (JSON.stringify(all.map((m) => m.name)) !== JSON.stringify(discovered))
    throw Error("Deployment migration registry rejected");
}
export async function assertRestoreRunner({ emptySource = false, target = false } = {}) {
  if (typeof emptySource !== "boolean" || typeof target !== "boolean")
    throw Error("Restore input rejected");
  const sourceURL = process.env.DATABASE_URL ?? "";
  const source = assertCrmTarget(sourceURL);
  const runID = process.env.HUA_CRM_RESTORE_RUN_ID ?? "";
  if (process.env.HUA_CRM_ISOLATED !== "true" || !/^[a-f0-9]{32}$/.test(runID))
    throw Error("Parent restore runner required");
  const originalSource = process.env.HUA_CRM_RESTORE_SOURCE_DB ?? "";
  if (
    !/^hua_crm_test_[a-f0-9]{32}$/.test(originalSource) ||
    (source.pathname.slice(1) === originalSource) === target
  )
    throw Error("Restore source binding rejected");
  const cluster = process.env.CRM_CLUSTER_ROOT;
  if (
    cluster !== "/var/lib/postgresql/data" &&
    (!cluster || (await realpath(cluster)) !== (await realpath(".local/crm/pgdata")))
  )
    throw Error("Restore cluster rejected");
  const client = new pg.Client({ connectionString: sourceURL });
  try {
    await client.connect();
    await identity(client, source, runID);
    const parent = resolve(".local");
    await mkdir(parent, { mode: 0o700, recursive: true });
    const st = await lstat(parent);
    if (!st.isDirectory() || st.uid !== process.getuid?.() || (await realpath(parent)) !== parent)
      throw Error("Restore parent path rejected");
    if (emptySource) await emptyTarget(client);
    return Object.freeze({ sourceURL, runID });
  } finally {
    await client.end();
  }
}
async function privateDirectory(path) {
  const st = await lstat(path).catch(() => null);
  if (
    !st?.isDirectory() ||
    st.mode & 0o077 ||
    st.uid !== process.getuid?.() ||
    (await realpath(path)) !== path
  )
    throw Error("Private restore path rejected");
  return `${st.dev}:${st.ino}`;
}
async function context(o, work) {
  if (![o.sourceURL, o.targetURL, o.root, o.runID].every((v) => typeof v === "string"))
    throw Error("Restore input rejected");
  const source = assertCrmTarget(o.sourceURL),
    target = assertCrmTarget(o.targetURL);
  if (source.pathname === target.pathname) throw Error("Restore databases must be different");
  if (o.sourceURL !== process.env.DATABASE_URL) throw Error("Restore runner source mismatch");
  if (!/^[a-f0-9]{32}$/.test(o.runID) || o.root !== resolve(".local/crm-access-restore-" + o.runID))
    throw Error("Private restore path rejected");
  await privateDirectory(o.root);
  if (process.env.HUA_CRM_ISOLATED !== "true") throw Error("Restore runner required");
  const cluster = process.env.CRM_CLUSTER_ROOT;
  if (
    cluster !== "/var/lib/postgresql/data" &&
    (!cluster || (await realpath(cluster)) !== (await realpath(".local/crm/pgdata")))
  )
    throw Error("Restore cluster rejected");
  const clients = [source, target].map(
    (url) => new pg.Client({ connectionString: url.toString() }),
  );
  try {
    for (let i = 0; i < clients.length; i++) {
      await clients[i].connect();
      await identity(clients[i], [source, target][i], o.runID);
    }
    if (!(await clients[1].query("SELECT pg_try_advisory_lock(748312,1) AS held")).rows[0].held)
      throw Error("Restore target busy");
    await emptyTarget(clients[1]);
    return await work({ source: clients[0], target: clients[1], urls: [source, target] });
  } finally {
    await Promise.allSettled(clients.map((c) => c.end()));
  }
}
async function identity(client, url, runID) {
  const r = (
    await client.query(
      "SELECT current_user AS role,current_database() AS name,current_setting('data_directory') AS directory," +
        "current_setting('server_version_num')::int AS version,shobj_description(oid,'pg_database') AS owner " +
        "FROM pg_database WHERE datname=current_database()",
    )
  ).rows[0];
  if (
    !r ||
    r.role !== "crm_owner" ||
    r.name !== url.pathname.slice(1) ||
    r.directory !== process.env.CRM_CLUSTER_ROOT ||
    r.version < 150000 ||
    r.version >= 160000 ||
    r.owner !== "hua-crm-restore:" + runID
  )
    throw Error("Restore run ownership rejected");
}
export { identity as verifyRestoreIdentity };
async function emptyTarget(client) {
  const nonSystem = "n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'";
  const r = await client.query(
    "SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE " +
      nonSystem +
      " UNION ALL SELECT 1 FROM pg_namespace n WHERE " +
      nonSystem +
      " AND n.nspname <> 'public'" +
      " UNION ALL SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE " +
      nonSystem +
      " UNION ALL SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE " +
      nonSystem +
      " UNION ALL SELECT 1 FROM pg_depend d JOIN pg_namespace n ON " +
      "d.refclassid='pg_namespace'::regclass AND d.refobjid=n.oid WHERE " +
      nonSystem +
      " UNION ALL SELECT 1 FROM pg_extension WHERE extname <> 'plpgsql'" +
      " UNION ALL SELECT 1 FROM pg_largeobject_metadata UNION ALL SELECT 1 FROM pg_event_trigger" +
      " UNION ALL SELECT 1 FROM pg_foreign_data_wrapper UNION ALL SELECT 1 FROM pg_foreign_server" +
      " UNION ALL SELECT 1 FROM pg_publication UNION ALL SELECT 1 FROM pg_subscription" +
      " UNION ALL SELECT 1 FROM pg_default_acl UNION ALL SELECT 1 FROM pg_db_role_setting " +
      "WHERE setdatabase=(SELECT oid FROM pg_database WHERE datname=current_database()) LIMIT 1",
  );
  if (r.rowCount) throw Error("Restore target not empty");
}
async function members(directory, expected) {
  if (canonicalHash((await readdir(directory)).sort()) !== canonicalHash([...expected].sort()))
    throw Error("Restore archive members rejected");
}
async function pinnedMedia(from, inventory) {
  await privateDirectory(from);
  await members(from, Object.keys(inventory));
  const files = [];
  for (const [name, hash] of Object.entries(inventory)) {
    const bytes = await privateRead(join(from, name));
    if (bytes.length !== hash.bytes || sha256(bytes) !== hash.sha256)
      throw Error("Restore media rejected");
    files.push([name, bytes]);
  }
  return files;
}
async function clientCommand(name, args, url, output, input) {
  const env = {
    PATH: process.env.PATH,
    LANG: "C.UTF-8",
    PGHOST: url.hostname,
    PGPORT: url.port,
    PGDATABASE: url.pathname.slice(1),
    PGUSER: url.username,
    PGPASSWORD: decodeURIComponent(url.password),
    PGSSLMODE: "disable",
    PGPASSFILE: "/dev/null",
    PGCONNECT_TIMEOUT: "10",
  };
  let command = join(
    process.env.PG_BINDIR ||
      (process.platform === "darwin"
        ? "/opt/homebrew/opt/postgresql@15/bin"
        : "/usr/lib/postgresql/15/bin"),
    name,
  );
  if (process.env.CRM_CLUSTER_ROOT === "/var/lib/postgresql/data") {
    command = "docker";
    args = [
      "run",
      "--rm",
      "--network",
      "host",
      ...(input ? ["-i"] : []),
      ...Object.keys(env)
        .filter((k) => k.startsWith("PG"))
        .flatMap((k) => ["-e", k]),
      "postgres:15",
      name,
      ...args,
    ];
  }
  await runPrivate(command, args, { env, output, input, signal: AbortSignal.timeout(120000) });
}
async function copyMedia(to, files) {
  await mkdir(to, { mode: 0o700 });
  await privateDirectory(to);
  for (const [name, bytes] of files)
    await writeFile(join(to, name), bytes, { mode: 0o600, flag: "wx" });
}
export async function captureCrmAccessRestore(o) {
  o = Object.freeze({ ...o });
  return context(o, async ({ source, urls }) => {
    await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    try {
      const media = join(o.root, "source-media"),
        archive = join(o.root, "archive");
      const snapshot = (await source.query("SELECT pg_export_snapshot() AS id")).rows[0].id;
      await privateDirectory(media);
      const inventory = await canonicalInventory(source, media);
      await mkdir(archive, { mode: 0o700 });
      await clientCommand(
        "pg_dump",
        [
          "--format=custom",
          "--no-owner",
          "--no-acl",
          "--lock-wait-timeout=5000",
          "--snapshot",
          snapshot,
        ],
        urls[0],
        join(archive, "database.dump"),
      );
      await copyMedia(join(archive, "media"), await pinnedMedia(media, inventory.media));
      await source.query("ROLLBACK");
      await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      if (
        canonicalHash(await canonicalInventory(source, media)) !== canonicalHash(inventory) ||
        canonicalHash(
          await mediaInventory(join(archive, "media"), Object.keys(inventory.media)),
        ) !== canonicalHash(inventory.media)
      )
        throw Error("Restore source changed");
      const dump = await privateRead(join(archive, "database.dump"));
      const bytes = JSON.stringify({
        version: 1,
        inventory,
        dump: { bytes: dump.length, sha256: sha256(dump) },
      });
      await writeFile(join(archive, "manifest.json"), bytes, { mode: 0o600, flag: "wx" });
      const proof = Object.freeze({ manifestHash: sha256(bytes) });
      proofs.set(proof, binding(o));
      return proof;
    } finally {
      await source.query("ROLLBACK");
    }
  });
}
export async function restoreCrmAccess(o, proof) {
  o = Object.freeze({ ...o });
  if (!proof || proofs.get(proof) !== binding(o)) throw Error("Restore proof rejected");
  return context(o, async ({ target, urls }) => {
    const archive = join(o.root, "archive"),
      media = join(archive, "media");
    const paths = [o.root, archive, media];
    const directories = await Promise.all(paths.map(privateDirectory));
    await members(archive, ["database.dump", "manifest.json", "media"]);
    const bytes = await privateRead(join(archive, "manifest.json"));
    if (sha256(bytes) !== proof.manifestHash) throw Error("Restore manifest rejected");
    const m = JSON.parse(bytes.toString());
    const dump = await privateRead(join(archive, "database.dump"));
    if (
      m.version !== 1 ||
      dump.length !== m.dump.bytes ||
      sha256(dump) !== m.dump.sha256 ||
      canonicalHash(await mediaInventory(media, Object.keys(m.inventory.media))) !==
        canonicalHash(m.inventory.media)
    )
      throw Error("Restore archive rejected");
    const files = await pinnedMedia(media, m.inventory.media);
    if (
      canonicalHash(await Promise.all(paths.map(privateDirectory))) !== canonicalHash(directories)
    )
      throw Error("Restore directory changed");
    await members(archive, ["database.dump", "manifest.json", "media"]);
    await members(media, Object.keys(m.inventory.media));
    await identity(target, urls[1], o.runID);
    await emptyTarget(target);
    proofs.delete(proof);
    const restored = join(o.root, "restored-media");
    await copyMedia(restored, files);
    await clientCommand(
      "pg_restore",
      [
        "--exit-on-error",
        "--single-transaction",
        "--no-owner",
        "--no-acl",
        "--dbname=" + urls[1].pathname.slice(1),
      ],
      urls[1],
      undefined,
      dump,
    );
    if (canonicalHash(await canonicalInventory(target, restored)) !== canonicalHash(m.inventory))
      throw Error("Restore inventory rejected");
    return { inventoryHash: canonicalHash(m.inventory) };
  });
}

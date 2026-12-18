import path from "node:path";
import { readPackage } from "./offline-backup-package.mjs";
import { ownedSpace, writePrivate, syncDirectory } from "./offline-backup-files.mjs";
import { unpackMedia } from "./offline-backup-media.mjs";
import { startOfflinePostgres } from "./offline-backup-postgres.mjs";
import { canonicalInventory } from "./trial-backup-bundle.mjs";
import { canonicalHash, sha256 } from "./trial-backup-config.mjs";

const quoted = (name) => '"' + name.replaceAll('"', '""') + '"';
async function observe(client) {
  const columns = (
    await client.query(
      "SELECT table_name,column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position",
    )
  ).rows;
  const constraints = (
    await client.query(
      `SELECT c.conrelid::regclass::text AS relation,c.conname,pg_get_constraintdef(c.oid) AS definition
       FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace
       WHERE n.nspname='public' ORDER BY relation,c.conname`,
    )
  ).rows;
  const triggers = (
    await client.query(
      `SELECT c.relname,t.tgname,pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t
       JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='public' AND NOT t.tgisinternal ORDER BY c.relname,t.tgname`,
    )
  ).rows;
  const functions = (
    await client.query(
      `SELECT p.proname,pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_get_functiondef(p.oid) AS definition FROM pg_proc p
       JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.prokind='f' ORDER BY p.proname,arguments`,
    )
  ).rows;
  const indexes = (
    await client.query(
      "SELECT tablename,indexname,indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY tablename,indexname",
    )
  ).rows;
  const sequences = [];
  const names = (
    await client.query(
      "SELECT sequencename FROM pg_sequences WHERE schemaname='public' ORDER BY sequencename",
    )
  ).rows;
  for (const { sequencename: name } of names) {
    const row = (
      await client.query(`SELECT last_value::text,is_called FROM public.${quoted(name)}`)
    ).rows[0];
    sequences.push({ name, ...row });
  }
  const migrations = (await client.query("SELECT to_regclass('public.payload_migrations') AS name"))
    .rows[0].name
    ? (await client.query("SELECT name FROM public.payload_migrations ORDER BY id")).rows.map(
        (r) => r.name,
      )
    : [];
  return {
    schemaSHA256: canonicalHash({ columns, constraints, triggers, functions, indexes }),
    sequences,
    migrations,
  };
}
export async function restoreOffline({
  bundle,
  parent,
  bin,
  signal = AbortSignal.timeout(300000),
}) {
  const checked = await readPackage(bundle, signal);
  if (checked.files["database.dump"].subarray(0, 5).toString() !== "PGDMP")
    throw Error("Offline custom dump required");
  const expected = JSON.parse(checked.files["inventory.json"].toString());
  if (!expected || !expected.tables || !expected.media) throw Error("Offline inventory rejected");
  const work = await ownedSpace(parent, "restore-", 1024 * 1024 * 1024);
  const media = await unpackMedia(
    checked.files["media.tar.gz"],
    work.directory,
    expected.media,
    signal,
  );
  let cluster;
  let client;
  let report;
  let failed = false;
  let stage = "startup";
  try {
    cluster = await startOfflinePostgres({ parent: work.directory, bin, signal });
    stage = "restore";
    // Restore the validated in-memory bytes, never re-open a caller-controlled dump path.
    const dump = path.join(work.directory, "database.dump");
    await writePrivate(dump, checked.files["database.dump"]);
    await cluster.run("pg_restore", [
      "--exit-on-error",
      "--no-owner",
      "--no-acl",
      "--single-transaction",
      "-d",
      "postgres",
      dump,
    ]);
    signal.throwIfAborted();
    stage = "compare";
    client = await cluster.client();
    const inventory = await canonicalInventory(client, media, signal);
    if (canonicalHash(inventory) !== canonicalHash(expected))
      throw Error("Offline inventory mismatch");
    const observed = await observe(client);
    report = {
      version: 1,
      kind: "synthetic-v1",
      ok: true,
      batch: checked.receipt.batch,
      sourceSHA: checked.receipt.sourceSHA,
      inventorySHA256: canonicalHash(inventory),
      ...observed,
      directory: work.directory,
      databaseDirectory: cluster.pgdata,
      media,
      stopped: true,
    };
  } catch {
    failed = true;
  } finally {
    try {
      await client?.end();
    } catch {
      failed = true;
      stage = "client-close";
    }
    try {
      await cluster?.stop();
    } catch {
      failed = true;
      stage = "stop";
    }
  }
  await work.check();
  if (failed || !report || signal.aborted) {
    await writePrivate(
      path.join(work.directory, "FAILED.json"),
      JSON.stringify({ ok: false, stage }),
    );
    throw Error("Offline restore failed; private evidence retained");
  }
  const bytes = Buffer.from(JSON.stringify(report));
  await writePrivate(path.join(work.directory, "report.json"), bytes);
  await syncDirectory(work.directory);
  signal.throwIfAborted();
  await writePrivate(path.join(work.directory, "SUCCESS"), sha256(bytes));
  await syncDirectory(work.directory);
  return { ...report, reportSHA256: sha256(bytes) };
}

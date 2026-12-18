import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, readFile, writeFile, readdir } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { startOfflinePostgres } from "../../scripts/lib/offline-backup-postgres.mjs";
import { restoreOffline } from "../../scripts/lib/offline-backup-restore.mjs";
import { materialize } from "../../scripts/lib/offline-backup-package.mjs";
import { canonicalInventory } from "../../scripts/lib/trial-backup-bundle.mjs";
import { offlineFixture } from "../helpers/offline-backup-fixture.mjs";
import { interruptOfflineRestore } from "../helpers/offline-restore-interrupt.mjs";
import { runOffline } from "../../scripts/lib/offline-backup-process.mjs";

const bin = process.env.PG_BINDIR || "/opt/homebrew/opt/postgresql@15/bin";
const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "hua-offline-integration-")));
const source = await startOfflinePostgres({ parent, bin });
let c;
try {
  c = await source.client();
  await c.query(
    "CREATE TABLE content_media(filename text); CREATE TABLE facts(id serial PRIMARY KEY,value text)",
  );
  await c.query("INSERT INTO facts(value) VALUES('synthetic alpha'),('synthetic beta')");
  await c.query("SELECT setval('facts_id_seq', 42, true)");
  const image = Buffer.from("synthetic image bytes");
  const media = path.join(parent, "source-media");
  await mkdir(media, { mode: 0o700 });
  await writeFile(path.join(media, "abc.webp"), image, { mode: 0o600 });
  await c.query("INSERT INTO content_media VALUES('abc.webp')");
  assert.equal((await c.query("SHOW listen_addresses")).rows[0].listen_addresses, "");
  const inventory = await canonicalInventory(c, media);
  const tarVersion = await runOffline("/usr/bin/tar", ["--version"]);
  const tarFormat = tarVersion.toString().includes("bsdtar") ? "gnutar" : "gnu";
  const actualTar = await runOffline("/usr/bin/tar", [
    "--format=" + tarFormat,
    "-czf",
    "-",
    "-C",
    media,
    ".",
  ]);
  const dump = await source.run("pg_dump", ["--format=custom", "--no-owner", "--no-acl"]);
  const fixture = await offlineFixture({
    "database.dump": dump,
    "media.tar.gz": actualTar,
    "inventory.json": Buffer.from(JSON.stringify(inventory)),
  });
  const bundle = await materialize({
    approval: fixture.approval,
    input: fixture.root,
    parent: fixture.parent,
  });
  const result = await restoreOffline({ bundle: bundle.directory, parent, bin });
  assert.equal(result.ok, true);
  assert.equal(result.inventorySHA256.length, 64);
  assert.equal(result.stopped, true);
  assert.equal(result.sequences.find((s) => s.name === "facts_id_seq").last_value, "42");
  assert.deepEqual(await readFile(path.join(result.media, "abc.webp")), image);
  assert.equal(await readFile(path.join(result.directory, "SUCCESS"), "utf8"), result.reportSHA256);
  console.log(
    "PASS synthetic dump -> sealed bundle -> socket-only independent PG15 -> exact inventory, media and sequence; owned stop",
  );

  const wrongInventory = structuredClone(inventory);
  wrongInventory.tables.facts.sha256 = "0".repeat(64);
  const badFixture = await offlineFixture({
    ...fixture.files,
    "inventory.json": Buffer.from(JSON.stringify(wrongInventory)),
  });
  const badBundle = await materialize({
    approval: badFixture.approval,
    input: badFixture.root,
    parent: badFixture.parent,
  });
  const before = new Set(await readdir(parent));
  await assert.rejects(restoreOffline({ bundle: badBundle.directory, parent, bin }));
  for (const name of (await readdir(parent)).filter((n) => !before.has(n))) {
    const children = await readdir(path.join(parent, name));
    assert.ok(!children.includes("SUCCESS"));
    for (const clusterName of children.filter((child) => child.startsWith("pg-"))) {
      const pgfiles = await readdir(path.join(parent, name, clusterName, "pgdata"));
      assert.ok(!pgfiles.includes("postmaster.pid"));
    }
  }
  console.log(
    "PASS same-count content mismatch fails; no success marker; failed restore cluster stopped",
  );

  const ownerPath = path.join(source.directory, "owner.json");
  const owner = await readFile(ownerPath);
  await writeFile(ownerPath, JSON.stringify({ wrong: true }));
  await assert.rejects(source.stop());
  assert.equal((await c.query("SELECT count(*)::int AS n FROM facts")).rows[0].n, 2);
  await writeFile(ownerPath, owner);
  console.log("PASS mismatched owner refuses signal and original fixture remains usable");

  const pidPath = path.join(source.pgdata, "postmaster.pid");
  const originalPID = await readFile(pidPath);
  const changed = originalPID.toString().split("\n");
  changed[2] = String(Number(changed[2]) + 1);
  await writeFile(pidPath, changed.join("\n"));
  try {
    await assert.rejects(source.stop());
    assert.equal((await c.query("SELECT 1 AS n")).rows[0].n, 1);
  } finally {
    await writeFile(pidPath, originalPID);
  }
  console.log("PASS replaced postmaster startup identity refuses signal");
  await interruptOfflineRestore({ source, client: c, parent, files: fixture.files, bin });
  await interruptOfflineRestore({
    source,
    client: c,
    parent,
    files: fixture.files,
    bin,
    refuseStop: true,
  });
} finally {
  await c?.end();
  await source.stop();
  console.log("Synthetic evidence retained at " + parent);
}

import assert from "node:assert/strict";
import test from "node:test";
import { chmod, readFile, writeFile, rm, symlink, link, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { offlineFixture } from "./helpers/offline-backup-fixture.mjs";
import { materialize, readPackage } from "../scripts/lib/offline-backup-package.mjs";

test("offline materialization seals exact bytes and independently rechecks package", async () => {
  const f = await offlineFixture();
  try {
    const result = await materialize({ approval: f.approval, input: f.root, parent: f.parent });
    const restored = await readPackage(result.directory);
    assert.equal(restored.receipt.sourceSHA, f.record.sourceSHA);
    for (const [name, bytes] of Object.entries(f.files))
      assert.deepEqual(restored.files[name], bytes);
    await writeFile(path.join(result.directory, "INVALID"), "synthetic failed publication", {
      mode: 0o600,
    });
    await assert.rejects(readPackage(result.directory));
    await unlink(path.join(result.directory, "INVALID"));
    await writeFile(path.join(result.directory, "database.dump"), "same sized bad bytes");
    await assert.rejects(readPackage(result.directory));
  } finally {
    await rm(f.parent, { recursive: true, force: true });
  }
});

test("offline rejects bad binding, duplicate approvals, links and shared permissions", async () => {
  const f = await offlineFixture();
  const run = () => materialize({ approval: f.approval, input: f.root, parent: f.parent });
  try {
    for (const record of [
      { ...f.record, batch: f.batch.replace(/a/g, "b") },
      { ...f.record, completeSHA256: "0".repeat(64) },
      { ...f.record, kind: "production" },
      { ...f.record, previousBatch: [f.batch] },
      { ...f.record, surprise: true },
    ]) {
      await writeFile(f.approval, JSON.stringify(record));
      await assert.rejects(run());
    }
    await writeFile(f.approval, JSON.stringify(f.record).replace("{", '{"version":1,'));
    await assert.rejects(run());
    await writeFile(f.approval, JSON.stringify(f.record));
    await chmod(f.parent, 0o755);
    await assert.rejects(run());
    await chmod(f.parent, 0o700);
    const latest = path.join(f.root, "latest.json");
    const original = await readFile(latest);
    await unlink(latest);
    await symlink(f.approval, latest);
    await assert.rejects(run());
    await unlink(latest);
    await writeFile(latest, original, { mode: 0o600 });
    await link(latest, path.join(f.parent, "linked.json"));
    await assert.rejects(run());
  } finally {
    await rm(f.parent, { recursive: true, force: true });
  }
});

test("offline cancellation never seals a package or overwrites earlier evidence", async () => {
  const f = await offlineFixture();
  try {
    const good = await materialize({ approval: f.approval, input: f.root, parent: f.parent });
    const before = await readFile(path.join(good.directory, "COMPLETE"));
    await assert.rejects(
      materialize({
        approval: f.approval,
        input: f.root,
        parent: f.parent,
        signal: AbortSignal.abort(),
      }),
    );
    assert.deepEqual(await readFile(path.join(good.directory, "COMPLETE")), before);
    await unlink(path.join(good.directory, "COMPLETE"));
    await assert.rejects(readPackage(good.directory));
    assert.ok((await readdir(f.parent)).includes(path.basename(good.directory)));
  } finally {
    await rm(f.parent, { recursive: true, force: true });
  }
});

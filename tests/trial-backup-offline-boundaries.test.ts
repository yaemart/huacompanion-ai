import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, realpath, rm, chmod } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runOffline } from "../scripts/lib/offline-backup-process.mjs";
import { offlineFixture } from "./helpers/offline-backup-fixture.mjs";
import { materialize } from "../scripts/lib/offline-backup-package.mjs";

test("offline pinned filesystem rejects ancestor races and failed publication", async () => {
  for (const mode of [
    "race-read",
    "race-write",
    "seal-remove",
    "seal-invalid",
    "seal-close",
    "success-sync",
    "success-close",
  ]) {
    const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "hua-fs-probe-")));
    try {
      await runOffline(process.execPath, [
        path.resolve("tests/helpers/offline-files-probe.mjs"),
        mode,
        parent,
      ]);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  }
});

test("offline object ancestors must remain private inside the input root", async () => {
  const f = await offlineFixture();
  try {
    await chmod(path.join(f.root, "auto"), 0o777);
    await assert.rejects(materialize({ approval: f.approval, input: f.root, parent: f.parent }));
  } finally {
    await rm(f.parent, { recursive: true, force: true });
  }
});

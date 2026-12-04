import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, chmod, writeFile, symlink, readFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { backupState } from "../scripts/lib/trial-backup-state.mjs";

test("state survives reopen, rejects live duplicate lock and never truncates symlink targets", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "hua-backup-state-"));
  try {
    const state = await backupState(root);
    await state.write({ phase: "maintenance", lastAttemptSlot: "2026-12-02" });
    assert.equal((await (await backupState(root)).read()).phase, "maintenance");
    await state.markLock();
    await assert.rejects(state.markLock());
    await state.clearLock();
    const target = path.join(root, "untouched");
    await writeFile(target, "original");
    await symlink(target, path.join(root, ".backup-ops/run.lock"));
    await assert.rejects(state.markLock());
    assert.equal(await readFile(target, "utf8"), "original");
    await chmod(path.join(root, ".backup-ops"), 0o777);
    await assert.rejects(backupState(root));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("state rejects a substituted directory and malformed prior state", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "hua-backup-state-"));
  try {
    const other = path.join(root, "other");
    await mkdir(other);
    await symlink(other, path.join(root, ".backup-ops"));
    await assert.rejects(backupState(root));
    await rm(path.join(root, ".backup-ops"));
    const state = await backupState(root);
    await writeFile(path.join(root, ".backup-ops/state.json"), "broken");
    await assert.rejects(state.read(), /Backup state unreadable/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("authoritative PostgreSQL ownership reconciles a reused PID without clearing other files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "hua-backup-state-"));
  try {
    const state = await backupState(root);
    await state.markLock();
    await state.markLock({ query: async () => ({ rows: [{ owned: true }] }) });
    await assert.rejects(state.markLock({ query: async () => ({ rows: [{ owned: false }] }) }));
    assert.equal(
      await readFile(path.join(root, ".backup-ops/run.lock"), "utf8"),
      String(process.pid),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("lock cleanup is idempotent only for absence and surfaces other filesystem failures", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "hua-backup-state-"));
  try {
    const state = await backupState(root);
    await state.clearLock();
    await mkdir(path.join(root, ".backup-ops/run.lock"));
    await assert.rejects(state.clearLock(), /^Error: Backup lock cleanup failed$/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

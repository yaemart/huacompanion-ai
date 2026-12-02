import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, symlink, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { backupConfig, canonicalHash, backupSlot } from "../scripts/lib/trial-backup-config.mjs";
import { mediaInventory } from "../scripts/lib/trial-backup-bundle.mjs";

const env = {
  APP_ENV: "trial",
  TRIAL_WORKERS_ENABLED: "false",
  TRIAL_BACKUP_SOURCE_SHA: "a".repeat(40),
  RENDER_GIT_COMMIT: "a".repeat(40),
  TRIAL_BACKUP_BUCKET: "huacompanion-trial-backups",
  TRIAL_BACKUP_R2_ENDPOINT: "https://" + "b".repeat(32) + ".r2.cloudflarestorage.com",
  TRIAL_BACKUP_R2_ACCESS_KEY_ID: "test-id",
  TRIAL_BACKUP_R2_SECRET_ACCESS_KEY: "test-secret",
};
test("backup rejects unsafe deployment before external work and returns no secret values", () => {
  assert.equal(backupConfig(env).bucket, env.TRIAL_BACKUP_BUCKET);
  for (const patch of [
    { APP_ENV: "local" },
    { TRIAL_WORKERS_ENABLED: "true" },
    { RENDER_GIT_COMMIT: "c".repeat(40) },
    { TRIAL_BACKUP_SOURCE_SHA: "bad" },
    { TRIAL_BACKUP_R2_ENDPOINT: "https://user:secret@evil.invalid" },
    { TRIAL_BACKUP_R2_SECRET_ACCESS_KEY: "" },
  ])
    assert.throws(() => backupConfig({ ...env, ...patch }), /Backup configuration rejected/);
  assert.throws(
    () => backupConfig({ ...env, TRIAL_BACKUP_R2_ENDPOINT: "secret-value" }),
    (e: Error) => !e.message.includes("secret-value"),
  );
});
test("canonical rows ignore object key order but preserve array order and changed data", () => {
  assert.equal(canonicalHash({ b: [1, 2], a: 3 }), canonicalHash({ a: 3, b: [1, 2] }));
  assert.notEqual(canonicalHash({ a: [1, 2] }), canonicalHash({ a: [2, 1] }));
  assert.notEqual(canonicalHash({ a: 1 }), canonicalHash({ a: 2 }));
});
test("UTC daily slot respects 20:00 boundary including month rollover", () => {
  assert.equal(backupSlot(new Date("2026-12-02T19:59:59Z")), "2026-12-01");
  assert.equal(backupSlot(new Date("2026-12-02T20:00:00Z")), "2026-12-02");
  assert.equal(backupSlot(new Date("2027-01-01T01:00:00Z")), "2026-12-31");
});
test("media inventory excludes exact operations namespace and rejects links and missing references", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "hua-media-test-"));
  try {
    const name = "a".repeat(8) + "-1111-2222-3333-444444444444.webp";
    const bytes = Buffer.from("synthetic-media");
    await writeFile(path.join(root, name), bytes);
    const ops = path.join(root, ".backup-ops");
    await writeFile(ops, "must-not-be-read");
    const result = await mediaInventory(root, [name]);
    assert.deepEqual(Object.keys(result), [name]);
    assert.equal(result[name].sha256, createHash("sha256").update(bytes).digest("hex"));
    await assert.rejects(mediaInventory(root, ["missing.webp"]), /Media integrity/);
    await symlink(path.join(root, name), path.join(root, "link.webp"));
    await assert.rejects(mediaInventory(root, []), /Media integrity/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("backup mode refuses unsupported schedule values and checker refuses database credentials", () => {
  for (const patch of [
    { TRIAL_BACKUP_UTC_HOUR: "12" },
    { TRIAL_BACKUP_MAINTENANCE_MS: "0" },
    { TRIAL_BACKUP_SCHEDULE_ENABLED: "maybe" },
    { TRIAL_MAINTENANCE: "true" },
  ])
    assert.throws(() => backupConfig({ ...env, ...patch }));
  const checkEnv = {
    TRIAL_BACKUP_BUCKET: env.TRIAL_BACKUP_BUCKET,
    TRIAL_BACKUP_CHECK_ENDPOINT: env.TRIAL_BACKUP_R2_ENDPOINT,
    TRIAL_BACKUP_CHECK_ACCESS_KEY_ID: "id",
    TRIAL_BACKUP_CHECK_SECRET_ACCESS_KEY: "secret",
    DATABASE_URL: "postgresql://private",
  };
  assert.throws(() => backupConfig(checkEnv, true));
});

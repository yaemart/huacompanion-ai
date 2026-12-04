import path from "node:path";
import { randomBytes } from "node:crypto";
import { privateRead } from "./trial-backup-bundle.mjs";
import { FILE_NAMES, sha256, MAX_FILE_BYTES } from "./trial-backup-config.mjs";

export async function publishBundle(
  bundle,
  store,
  {
    sourceSHA,
    startedAt,
    capturedAt,
    now = () => new Date(),
    signal = AbortSignal.timeout(900000),
  },
) {
  try {
    if (!/^[a-f0-9]{40}$/.test(sourceSHA)) throw Error();
    const batch =
      "auto/" + now().toISOString().replace(/[-:.]/g, "") + "-" + randomBytes(16).toString("hex");
    const files = {};
    for (const name of FILE_NAMES) {
      signal.throwIfAborted();
      const bytes = await privateRead(path.join(bundle.directory, name));
      if (!bytes.length || bytes.length > MAX_FILE_BYTES) throw Error();
      files[name] = { bytes: bytes.length, sha256: sha256(bytes) };
      const key = batch + "/" + name;
      await store.putIfAbsent(key, bytes, signal);
      if (sha256(await store.get(key, signal)) !== files[name].sha256) throw Error();
    }
    const manifest = {
      version: 1,
      batch,
      sourceSHA,
      startedAt: startedAt.toISOString(),
      capturedAt: capturedAt.toISOString(),
      completedAt: now().toISOString(),
      files,
    };
    const bytes = Buffer.from(JSON.stringify(manifest));
    await store.putIfAbsent(batch + "/complete.json", bytes, signal);
    if (!bytes.equals(await store.get(batch + "/complete.json", signal))) throw Error();
    await store.putIndex(
      Buffer.from(JSON.stringify({ version: 1, batch, sha256: sha256(bytes) })),
      signal,
    );
    return manifest;
  } catch {
    throw Error("Backup publication failed");
  }
}
export async function runBackupCycle(deps, { maintenanceMs = 600000 } = {}) {
  let bundle;
  let phase = "freeze";
  try {
    const signal = AbortSignal.timeout(maintenanceMs);
    try {
      await deps.freeze(signal);
      phase = "capture";
      bundle = await deps.capture(signal);
      signal.throwIfAborted();
    } finally {
      const previous = phase;
      phase = "resume";
      await deps.resume();
      phase = previous;
    }
    phase = "publish";
    return await deps.publish(bundle);
  } catch (error) {
    if (error.message === "Backup capture cleanup failed") throw error;
    const captureStage = /^Backup capture failed: (space|inventory|dump|archive|compare)$/.exec(
      error.message,
    );
    throw Error("Backup cycle failed: " + phase + (captureStage ? "." + captureStage[1] : ""));
  } finally {
    await deps.cleanup(bundle).catch(() => {
      throw Error("Backup cycle cleanup failed");
    });
  }
}

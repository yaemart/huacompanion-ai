import { FILE_NAMES, MAX_FILE_BYTES, sha256 } from "./trial-backup-config.mjs";

export const BATCH_PATTERN = /^auto\/\d{8}T\d{9}Z-[a-f0-9]{32}$/;
const hex = (value, length) =>
  typeof value === "string" && new RegExp(`^[a-f0-9]{${length}}$`).test(value);
const object = (value) => value && typeof value === "object" && !Array.isArray(value);
const keys = (value, names) =>
  object(value) && Object.keys(value).sort().join() === [...names].sort().join();
function timestamp(value) {
  if (typeof value !== "string" || new Date(value).toISOString() !== value) throw Error();
  return Date.parse(value);
}
function indexValue(bytes) {
  const value = JSON.parse(bytes.toString());
  if (
    !keys(value, ["version", "batch", "sha256"]) ||
    value.version !== 1 ||
    typeof value.batch !== "string" ||
    !BATCH_PATTERN.test(value.batch) ||
    !hex(value.sha256, 64)
  )
    throw Error();
  return value;
}

export class BackupVerificationError extends Error {
  constructor(evidence) {
    super("Backup verification failed");
    this.evidence = evidence;
  }
}

export async function verifyBackupRead(
  store,
  record,
  { now = new Date(), signal = AbortSignal.timeout(60000) } = {},
) {
  let evidence;
  try {
    signal.throwIfAborted();
    const clock = now.getTime();
    if (
      !Number.isFinite(clock) ||
      !["baseline", "verify"].includes(record.mode) ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(record.operationID)
    )
      throw Error();
    const receipt = {
      version: 1,
      operationID: record.operationID,
      mode: record.mode,
      observedAt: now.toISOString(),
    };
    evidence = { ...receipt, ok: false, stage: "index" };
    const read = async (key, limit = 16384) => {
      signal.throwIfAborted();
      const bytes = await store.get(key, signal, limit);
      signal.throwIfAborted();
      if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > limit) throw Error();
      return bytes;
    };
    let first;
    try {
      first = await read("latest.json");
    } catch (error) {
      signal.throwIfAborted();
      if (
        record.mode === "baseline" &&
        error.name === "NoSuchKey" &&
        error.$metadata?.httpStatusCode === 404
      )
        return { ...receipt, ok: true, present: false };
      throw error;
    }
    const index = indexValue(first);
    Object.assign(evidence, {
      batch: index.batch,
      indexSHA256: sha256(first),
      completeSHA256: index.sha256,
      stage: "binding",
    });
    if (record.mode === "baseline")
      return {
        ...receipt,
        ok: true,
        present: true,
        batch: index.batch,
        indexSHA256: sha256(first),
        completeSHA256: index.sha256,
      };
    if (
      !hex(record.sourceSHA, 40) ||
      (record.previousBatch !== null && !BATCH_PATTERN.test(record.previousBatch)) ||
      record.previousBatch === index.batch
    )
      throw Error();
    const b0 = timestamp(record.b0);
    const lastSuccess = timestamp(record.lastSuccess);
    const completeKey = index.batch + "/complete.json";
    evidence.stage = "complete";
    const complete = await read(completeKey);
    if (sha256(complete) !== index.sha256) throw Error();
    const manifest = JSON.parse(complete.toString());
    if (
      !keys(manifest, [
        "version",
        "batch",
        "sourceSHA",
        "startedAt",
        "capturedAt",
        "completedAt",
        "files",
      ]) ||
      manifest.version !== 1 ||
      manifest.batch !== index.batch ||
      manifest.sourceSHA !== record.sourceSHA ||
      !keys(manifest.files, FILE_NAMES)
    )
      throw Error();
    const [start, capture, end] = [
      manifest.startedAt,
      manifest.capturedAt,
      manifest.completedAt,
    ].map(timestamp);
    if (
      b0 > start ||
      start > capture ||
      capture > end ||
      end !== lastSuccess ||
      end > clock + 300000 ||
      clock - start > 93600000
    )
      throw Error();
    const files = {};
    evidence.stage = "payloads";
    evidence.files = files;
    for (const name of FILE_NAMES) {
      const file = manifest.files[name];
      if (
        !keys(file, ["bytes", "sha256"]) ||
        !Number.isSafeInteger(file.bytes) ||
        file.bytes < 1 ||
        file.bytes > MAX_FILE_BYTES ||
        !hex(file.sha256, 64)
      )
        throw Error();
      signal.throwIfAborted();
      const key = index.batch + "/" + name;
      if ((await store.head(key, signal)).bytes !== file.bytes) throw Error();
      const bytes = await read(key, MAX_FILE_BYTES);
      const actualSHA = sha256(bytes);
      if (bytes.length !== file.bytes || actualSHA !== file.sha256) throw Error();
      files[name] = { bytes: bytes.length, sha256: actualSHA };
    }
    evidence.stage = "final-read";
    if (!(await read("latest.json")).equals(first) || !(await read(completeKey)).equals(complete))
      throw Error();
    signal.throwIfAborted();
    return {
      ...receipt,
      ok: true,
      batch: index.batch,
      sourceSHA: manifest.sourceSHA,
      startedAt: manifest.startedAt,
      capturedAt: manifest.capturedAt,
      completedAt: manifest.completedAt,
      indexSHA256: sha256(first),
      completeSHA256: index.sha256,
      files,
    };
  } catch {
    throw new BackupVerificationError(evidence);
  }
}

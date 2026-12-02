import { FILE_NAMES, sha256, MAX_FILE_BYTES } from "./trial-backup-config.mjs";
const object = (v) => v && typeof v === "object" && !Array.isArray(v);
const batchPattern = /^auto\/\d{8}T\d{9}Z-[a-f0-9]{32}$/;
export async function checkLatestBackup(
  store,
  { now = new Date(), maxAgeMs = 93600000, signal = AbortSignal.timeout(60000) } = {},
) {
  try {
    const index = JSON.parse((await store.get("latest.json", signal)).toString());
    if (
      !object(index) ||
      index.version !== 1 ||
      !batchPattern.test(index.batch) ||
      !/^[a-f0-9]{64}$/.test(index.sha256)
    )
      throw Error();
    const bytes = await store.get(index.batch + "/complete.json", signal);
    if (bytes.length > 16384 || sha256(bytes) !== index.sha256) throw Error();
    const m = JSON.parse(bytes.toString());
    if (
      !object(m) ||
      m.version !== 1 ||
      m.batch !== index.batch ||
      !/^[a-f0-9]{40}$/.test(m.sourceSHA) ||
      !object(m.files) ||
      Object.keys(m.files).sort().join() !== [...FILE_NAMES].sort().join()
    )
      throw Error();
    const times = [m.startedAt, m.capturedAt, m.completedAt].map((t) => {
      if (typeof t !== "string" || new Date(t).toISOString() !== t) throw Error();
      return Date.parse(t);
    });
    const [start, capture, end] = times;
    if (
      start > capture ||
      capture > end ||
      end > now.getTime() + 300000 ||
      now.getTime() - start > maxAgeMs
    )
      throw Error();
    for (const name of FILE_NAMES) {
      const f = m.files[name];
      if (
        !object(f) ||
        !Number.isSafeInteger(f.bytes) ||
        f.bytes < 1 ||
        f.bytes > MAX_FILE_BYTES ||
        !/^[a-f0-9]{64}$/.test(f.sha256)
      )
        throw Error();
      if ((await store.head(m.batch + "/" + name, signal)).bytes !== f.bytes) throw Error();
    }
    return { ok: true, batch: m.batch, completedAt: m.completedAt, sourceSHA: m.sourceSHA };
  } catch {
    throw Error("Backup check failed");
  }
}

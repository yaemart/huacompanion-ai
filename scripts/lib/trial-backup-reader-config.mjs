import { backupConfig } from "./trial-backup-config.mjs";
import { BATCH_PATTERN } from "./trial-backup-verify.mjs";

// Approval v1 is a flat object; decode each member before accepting the next key.
export function parseReaderRecord(bytes) {
  const text = bytes.toString("utf8");
  const token = /"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;
  let offset = 0;
  const skip = () => {
    while (/[ \t\r\n]/.test(text[offset] || "")) offset++;
  };
  const take = (character) => {
    skip();
    if (text[offset++] !== character) throw Error();
  };
  const value = () => {
    skip();
    token.lastIndex = offset;
    const match = token.exec(text);
    if (!match) throw Error();
    offset = token.lastIndex;
    return JSON.parse(match[0]);
  };
  take("{");
  const record = Object.create(null);
  skip();
  if (text[offset] !== "}")
    for (;;) {
      skip();
      if (text[offset] !== '"') throw Error();
      const key = value();
      if (Object.hasOwn(record, key)) throw Error();
      take(":");
      record[key] = value();
      skip();
      if (text[offset] !== ",") break;
      offset++;
    }
  take("}");
  skip();
  if (offset !== text.length) throw Error();
  return record;
}

function endpoint(value) {
  if (typeof value !== "string") throw Error();
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    !/^[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.port ||
    url.pathname !== "/"
  )
    throw Error();
  return url.origin + "/";
}
function time(value) {
  if (typeof value !== "string" || new Date(value).toISOString() !== value) throw Error();
  return Date.parse(value);
}
export function readerConfig(env, record) {
  try {
    if (
      !record ||
      typeof record !== "object" ||
      Array.isArray(record) ||
      record.version !== 1 ||
      !["baseline", "verify"].includes(record.mode)
    )
      throw Error();
    const fields = ["version", "mode", "operationID", "endpoint", "bucket", "sourceSHA"];
    if (record.mode === "verify") fields.push("b0", "previousBatch", "lastSuccess");
    if (
      Object.keys(record).length !== fields.length ||
      fields.some((field) => !Object.hasOwn(record, field)) ||
      typeof record.operationID !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(record.operationID) ||
      typeof record.sourceSHA !== "string" ||
      !/^[a-f0-9]{40}$/.test(record.sourceSHA)
    )
      throw Error();
    if (
      record.mode === "verify" &&
      (time(record.b0) > time(record.lastSuccess) ||
        (record.previousBatch !== null &&
          (typeof record.previousBatch !== "string" || !BATCH_PATTERN.test(record.previousBatch))))
    )
      throw Error();
    if (
      env.TRIAL_BACKUP_DRILL_ID !== undefined ||
      ["TRIAL_BACKUP_R2_ACCESS_KEY_ID", "TRIAL_BACKUP_R2_SECRET_ACCESS_KEY"].some((key) => env[key])
    )
      throw Error();
    const config = backupConfig(env, true);
    const approved = endpoint(record.endpoint);
    if (endpoint(config.endpoint) !== approved || config.bucket !== record.bucket) throw Error();
    return { ...config, endpoint: approved, sourceSHA: record.sourceSHA };
  } catch {
    throw Error("Backup verification failed");
  }
}

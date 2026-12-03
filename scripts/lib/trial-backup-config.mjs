import { createHash } from "node:crypto";

export const MAX_FILE_BYTES = 64 * 1024 * 1024;
export const OPS_NAME = ".backup-ops";
export const FILE_NAMES = ["database.dump", "media.tar.gz", "inventory.json"];
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
export function canonicalHash(value) {
  const sort = (v) =>
    v === null || typeof v !== "object"
      ? v
      : Array.isArray(v)
        ? v.map(sort)
        : Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, sort(v[k])]),
          );
  return sha256(JSON.stringify(sort(value)));
}
export function backupSlot(now) {
  const time = now.getTime();
  if (!Number.isFinite(time)) throw Error("Invalid backup clock");
  return new Date(time - 20 * 3600000).toISOString().slice(0, 10);
}
export function backupConfig(env, check = false) {
  const prefix = check ? "TRIAL_BACKUP_CHECK_" : "TRIAL_BACKUP_R2_";
  const bad = [];
  if (check && ["DATABASE_URL", "PAYLOAD_SECRET", "TRIAL_ACCESS_PASSWORD"].some((key) => env[key]))
    bad.push("CHECKER_SECRET_ISOLATION");
  if (!check) {
    for (const key of ["TRIAL_BACKUP_SCHEDULE_ENABLED", "TRIAL_BACKUP_RUN_ON_START"])
      if (env[key] && !["true", "false"].includes(env[key])) bad.push(key);
    if (env.TRIAL_BACKUP_UTC_HOUR && env.TRIAL_BACKUP_UTC_HOUR !== "20")
      bad.push("TRIAL_BACKUP_UTC_HOUR");
    if (env.TRIAL_BACKUP_MAINTENANCE_MS && env.TRIAL_BACKUP_MAINTENANCE_MS !== "600000")
      bad.push("TRIAL_BACKUP_MAINTENANCE_MS");
    if (env.TRIAL_MAINTENANCE === "true") bad.push("TRIAL_MAINTENANCE");
  }
  if (!check && env.APP_ENV !== "trial") bad.push("APP_ENV");
  if (!check && env.TRIAL_WORKERS_ENABLED !== "false") bad.push("TRIAL_WORKERS_ENABLED");
  if (
    !check &&
    (!/^[a-f0-9]{40}$/.test(env.TRIAL_BACKUP_SOURCE_SHA || "") ||
      env.TRIAL_BACKUP_SOURCE_SHA !== env.RENDER_GIT_COMMIT)
  )
    bad.push("TRIAL_BACKUP_SOURCE_SHA");
  const endpoint = env[prefix + "ENDPOINT"];
  try {
    const u = new URL(endpoint);
    if (
      u.protocol !== "https:" ||
      !/^[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(u.hostname) ||
      u.username ||
      u.password ||
      u.search ||
      u.hash ||
      u.port ||
      u.pathname !== "/"
    )
      throw Error();
  } catch {
    bad.push(prefix + "ENDPOINT");
  }
  for (const key of ["ACCESS_KEY_ID", "SECRET_ACCESS_KEY"])
    if (!env[prefix + key]) bad.push(prefix + key);
  let bucket = "huacompanion-trial-backups";
  const drillID = env.TRIAL_BACKUP_DRILL_ID;
  if (drillID !== undefined) {
    if (typeof drillID !== "string" || !/^[a-f0-9]{16}$/.test(drillID))
      bad.push("TRIAL_BACKUP_DRILL_ID");
    else bucket = "huacompanion-trial-drill-" + drillID;
    if (env.TRIAL_BACKUP_SCHEDULE_ENABLED !== "false") bad.push("TRIAL_BACKUP_SCHEDULE_ENABLED");
  }
  if (env.TRIAL_BACKUP_BUCKET !== bucket) bad.push("TRIAL_BACKUP_BUCKET");
  if (bad.length) throw Error(`Backup configuration rejected: ${bad.join(", ")}`);
  return {
    endpoint,
    bucket,
    sourceSHA: env.TRIAL_BACKUP_SOURCE_SHA,
    accessKeyId: env[prefix + "ACCESS_KEY_ID"],
    secretAccessKey: env[prefix + "SECRET_ACCESS_KEY"],
  };
}

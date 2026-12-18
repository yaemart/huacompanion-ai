import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const actor = fileURLToPath(new URL("./offline-backup-fs-actor.mjs", import.meta.url));
function operation(request, input) {
  const result = spawnSync(process.execPath, [actor, JSON.stringify(request)], {
    env: {},
    input,
    timeout: 10000,
    maxBuffer: 67125248,
  });
  if (result.error || result.status !== 0) {
    const failure = Error("Offline filesystem rejected");
    try {
      failure.code = JSON.parse(result.stderr.toString()).code;
    } catch {
      /* Fixed message only. */
    }
    throw failure;
  }
  return result.stdout;
}
const statValue = (value) => ({
  ...value,
  isDirectory: () => value.kind === "directory",
  isFile: () => value.kind === "file",
});
export async function checkedPath(value) {
  return statValue(JSON.parse(operation({ op: "stat", value })));
}
export async function privateDirectory(value) {
  const st = await checkedPath(value);
  if (!st.isDirectory() || st.uid !== process.getuid() || st.mode & 0o077)
    throw Error("Offline directory rejected");
  return st;
}
export async function readPrivate(value, limit = 67108864, boundary = path.dirname(value)) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 67108864)
    throw Error("Offline limit rejected");
  return operation({ op: "read", value, boundary, limit });
}
export async function writePrivate(value, bytes) {
  const input = Buffer.from(bytes);
  if (input.length > 67108864) throw Error("Offline write limit rejected");
  operation({ op: "write", value, boundary: path.dirname(value) }, input);
}
export function appendPrivate(value, bytes) {
  operation({ op: "append", value, boundary: path.dirname(value) }, Buffer.from(bytes));
}
export async function syncDirectory(value) {
  operation({ op: "sync", value, boundary: value });
}
export async function existsPrivate(value) {
  try {
    await checkedPath(value);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}
export async function ownedSpace(parent, prefix, minimumBytes = 0) {
  const created = JSON.parse(
    operation({ op: "space", value: parent, boundary: parent, prefix, minimumBytes }),
  );
  const directory = path.join(parent, created.name);
  const check = async () => {
    const st = await privateDirectory(directory);
    if (st.dev !== created.stat.dev || st.ino !== created.stat.ino)
      throw Error("Offline directory changed");
  };
  return { directory, check };
}
export async function commitMarker(directory, name, bytes, signal = AbortSignal.timeout(60000)) {
  const temporary = path.join(directory, name + ".tmp");
  try {
    await writePrivate(temporary, bytes);
    await syncDirectory(directory);
    signal.throwIfAborted();
    operation({ op: "publish", value: temporary, boundary: directory, target: name });
    await syncDirectory(directory);
    await syncDirectory(path.dirname(directory));
    signal.throwIfAborted();
  } catch {
    try {
      await writePrivate(path.join(directory, "INVALID"), "publication failed\n");
    } catch {
      /* Retain original failure. */
    }
    try {
      operation({ op: "remove", value: path.join(directory, name), boundary: directory });
    } catch {
      /* INVALID takes precedence. */
    }
    throw Error("Offline publication failed; evidence is invalid or indeterminate");
  }
}
export function offlineEnvironment(env) {
  const forbidden =
    /^(?:PG|DATABASE_URL$|PAYLOAD_SECRET$|TRIAL_ACCESS_PASSWORD$|TRIAL_BACKUP_|AWS_|RENDER_)/;
  if (Object.entries(env).some(([key, value]) => value && forbidden.test(key)))
    throw Error("Offline environment rejected");
}

import { constants } from "node:fs";
import { lstat, realpath, open, mkdtemp, statfs } from "node:fs/promises";
import path from "node:path";

const reject = () => {
  throw Error("Offline file boundary rejected");
};
export async function checkedPath(value) {
  if (typeof value !== "string" || !path.isAbsolute(value) || path.resolve(value) !== value)
    reject();
  let cursor = path.parse(value).root;
  for (const part of value.slice(cursor.length).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part);
    if ((await lstat(cursor)).isSymbolicLink()) reject();
  }
  if ((await realpath(value)) !== value) reject();
  return lstat(value);
}
export async function privateDirectory(value) {
  const st = await checkedPath(value);
  if (!st.isDirectory() || st.uid !== process.getuid() || st.mode & 0o077) reject();
  return st;
}
export async function readPrivate(value, limit = 64 * 1024 * 1024) {
  await checkedPath(value);
  const file = await open(value, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = await file.stat();
    if (
      !st.isFile() ||
      st.nlink !== 1 ||
      st.uid !== process.getuid() ||
      st.mode & 0o077 ||
      st.size > limit
    )
      reject();
    const chunks = [];
    let total = 0;
    for (;;) {
      const bytes = Buffer.alloc(Math.min(65536, limit + 1 - total));
      const { bytesRead } = await file.read(bytes);
      if (!bytesRead) break;
      total += bytesRead;
      if (total > limit) reject();
      chunks.push(bytes.subarray(0, bytesRead));
    }
    return Buffer.concat(chunks);
  } finally {
    await file.close();
  }
}
export async function writePrivate(value, bytes) {
  await privateDirectory(path.dirname(value));
  const file = await open(value, "wx", 0o600);
  try {
    await file.writeFile(bytes);
    await file.sync();
  } finally {
    await file.close();
  }
}
export async function syncDirectory(directory) {
  const file = await open(directory, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    await file.sync();
  } finally {
    await file.close();
  }
}
export async function ownedSpace(parent, prefix, minimumBytes = 0) {
  await privateDirectory(parent);
  const space = await statfs(parent);
  if (space.bavail * space.bsize < minimumBytes) reject();
  const directory = await mkdtemp(path.join(parent, prefix));
  const original = await privateDirectory(directory);
  const check = async () => {
    const st = await privateDirectory(directory);
    if (st.dev !== original.dev || st.ino !== original.ino) reject();
  };
  return { directory, check };
}
export function offlineEnvironment(env) {
  const forbidden =
    /^(?:PG|DATABASE_URL$|PAYLOAD_SECRET$|TRIAL_ACCESS_PASSWORD$|TRIAL_BACKUP_|AWS_|RENDER_)/;
  if (Object.entries(env).some(([key, value]) => value && forbidden.test(key)))
    throw Error("Offline environment rejected");
}

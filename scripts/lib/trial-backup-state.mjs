import { mkdir, lstat, open, rename, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { privateRead } from "./trial-backup-bundle.mjs";
import { OPS_NAME } from "./trial-backup-config.mjs";
export async function backupState(mediaRoot) {
  const directory = path.join(mediaRoot, OPS_NAME);
  await mkdir(directory, { mode: 0o700 }).catch((error) => {
    if (error.code !== "EEXIST") throw error;
  });
  const s = await lstat(directory);
  if (!s.isDirectory() || s.uid !== process.getuid?.() || s.mode & 0o077)
    throw Error("Backup state directory rejected");
  const filename = path.join(directory, "state.json");
  return {
    async read() {
      try {
        return JSON.parse((await privateRead(filename, 16384)).toString());
      } catch (error) {
        if (error.code === "ENOENT") return {};
        // Do not attach a credential-bearing filesystem cause.
        throw Error("Backup state unreadable");
      }
    },
    async write(value) {
      const tmp = path.join(directory, "state-" + randomBytes(16).toString("hex") + ".new");
      const file = await open(
        tmp,
        constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
        0o600,
      );
      try {
        await file.writeFile(JSON.stringify(value));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(tmp, filename);
    },
    // Lock is diagnostic only. PostgreSQL advisory lock is authoritative across crashed/restarted instances.
    async markLock(client) {
      if (client) {
        const lease = await client.query(`SELECT EXISTS (SELECT 1 FROM pg_locks
          WHERE locktype='advisory' AND pid=pg_backend_pid() AND classid=0
          AND objid=726290 AND objsubid=1 AND granted) AS owned`);
        if (lease.rows[0]?.owned !== true) throw Error("Backup database lock required");
      }
      const filename = path.join(directory, "run.lock");
      try {
        const old = (await privateRead(filename, 32)).toString();
        if (!/^[1-9][0-9]*$/.test(old)) throw Error("Backup lock rejected");
        if (!client) {
          try {
            process.kill(Number(old), 0);
            throw Error("Backup file lock active");
          } catch (error) {
            if (error.code !== "ESRCH") throw error;
          }
        }
        await unlink(filename);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      const file = await open(filename, "wx", 0o600);
      await file.writeFile(String(process.pid));
      await file.close();
    },
    async clearLock() {
      await unlink(path.join(directory, "run.lock")).catch((error) => {
        if (error.code !== "ENOENT") throw Error("Backup lock cleanup failed");
      });
    },
  };
}

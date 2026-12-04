import { constants } from "node:fs";
import { setInterval, clearInterval } from "node:timers";
import { open, readdir, lstat, realpath, mkdtemp, rm, statfs } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { canonicalHash, sha256, MAX_FILE_BYTES, OPS_NAME } from "./trial-backup-config.mjs";

export async function privateRead(filename, limit = MAX_FILE_BYTES) {
  const file = await open(
    filename,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const s = await file.stat();
    if (!s.isFile() || s.size > limit) throw Error("Backup file rejected");
    const chunks = [];
    let total = 0;
    for (;;) {
      const buffer = Buffer.alloc(Math.min(65536, limit + 1 - total));
      const { bytesRead } = await file.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      total += bytesRead;
      if (total > limit) throw Error("Backup file rejected");
      chunks.push(buffer.subarray(0, bytesRead));
    }
    return Buffer.concat(chunks);
  } finally {
    await file.close();
  }
}
export async function mediaInventory(root, references) {
  if (!(await lstat(root)).isDirectory()) throw Error("Media integrity rejected");
  root = await realpath(root);
  /** @type {Record<string, {bytes: number, sha256: string}>} */
  const result = {};
  for (const name of (await readdir(root)).sort()) {
    if (name === OPS_NAME) continue;
    if (!/^[a-f0-9-]+\.webp$/.test(name)) throw Error("Media integrity rejected");
    const file = path.join(root, name);
    if (!(await lstat(file)).isFile()) throw Error("Media integrity rejected");
    const bytes = await privateRead(file);
    result[name] = { bytes: bytes.length, sha256: sha256(bytes) };
  }
  if (references.some((name) => !Object.hasOwn(result, name)))
    throw Error("Media integrity rejected");
  return result;
}
export async function canonicalInventory(client, mediaRoot, signal) {
  await client.query("SET timezone TO 'UTC'");
  const tables = {};
  const names = await client.query(
    "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
  );
  for (const { tablename: name } of names.rows) {
    signal?.throwIfAborted();
    const quoted = '"' + name.replaceAll('"', '""') + '"';
    const hashes = [];
    for (let offset = 0; ; offset += 500) {
      signal?.throwIfAborted();
      const rows = await client.query(
        `SELECT to_jsonb(t) AS row FROM ${quoted} t ORDER BY to_jsonb(t)::text COLLATE "C" LIMIT 500 OFFSET $1`,
        [offset],
      );
      hashes.push(...rows.rows.map(({ row }) => canonicalHash(row)));
      if (hashes.length > 1000000) throw Error("Backup inventory limit");
      if (rows.rows.length < 500) break;
    }
    tables[name] = { count: hashes.length, sha256: sha256(hashes.sort().join("\n")) };
  }
  const refs = (await client.query("SELECT filename FROM content_media")).rows.map(
    (row) => row.filename,
  );
  return { tables, media: await mediaInventory(mediaRoot, refs) };
}
export async function runPrivate(command, args, { env, signal, output, watchFile, input } = {}) {
  if (input !== undefined && (!Buffer.isBuffer(input) || input.length > MAX_FILE_BYTES))
    throw Error("Backup input rejected");
  const file = output ? await open(output, "wx", 0o600) : undefined;
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        env,
        signal,
        stdio: [input ? "pipe" : "ignore", file?.fd ?? "ignore", "ignore"],
      });
      let inputFailed = false;
      let processFailed = false;
      if (input) {
        child.stdin.on("error", () => {
          inputFailed = true;
          child.kill("SIGTERM");
        });
        child.stdin.end(input);
      }
      let timer;
      if (file || watchFile)
        timer = setInterval(async () => {
          try {
            if ((file ? await file.stat() : await lstat(watchFile)).size > MAX_FILE_BYTES)
              child.kill("SIGKILL");
          } catch (error) {
            if (error.code !== "ENOENT") child.kill("SIGKILL");
          }
        }, 100);
      child.on("error", () => {
        processFailed = true;
      });
      child.on("close", (code) => {
        clearInterval(timer);
        if (code === 0 && !inputFailed && !processFailed) resolve();
        else reject(Error(inputFailed ? "Backup input rejected" : "Backup subprocess failed"));
      });
    });
    if (file && (await file.stat()).size > MAX_FILE_BYTES) throw Error("Backup file limit");
  } finally {
    await file?.close();
  }
}
export async function captureBundle({ databaseURL, mediaRoot, signal, client }) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "hua-trial-backup-"));
  const cleanup = () => rm(directory, { recursive: true, force: true });
  let stage = "space";
  try {
    const space = await statfs(directory);
    if (space.bavail * space.bsize < 4 * MAX_FILE_BYTES) throw Error("Backup space limit");
    stage = "inventory";
    const inventory = await canonicalInventory(client, mediaRoot, signal);
    stage = "dump";
    const connection = new URL(databaseURL);
    const sslmode = connection.searchParams.get("sslmode") || "prefer";
    if (!["disable", "allow", "prefer", "require", "verify-ca", "verify-full"].includes(sslmode))
      throw Error("Backup TLS configuration rejected");
    await runPrivate("pg_dump", ["--format=custom", "--no-owner", "--no-acl"], {
      env: {
        PATH: process.env.PATH,
        LANG: "C.UTF-8",
        PGHOST: connection.hostname,
        PGPORT: connection.port || "5432",
        PGDATABASE: decodeURIComponent(connection.pathname.slice(1)),
        PGUSER: decodeURIComponent(connection.username) || os.userInfo().username,
        PGPASSWORD: decodeURIComponent(connection.password),
        PGSSLMODE: sslmode,
        PGPASSFILE: "/dev/null",
        PGAPPNAME: "hua-trial-backup",
        PGCONNECT_TIMEOUT: "10",
      },
      signal,
      output: path.join(directory, "database.dump"),
    });
    stage = "archive";
    await runPrivate(
      "tar",
      [
        "--exclude=./" + OPS_NAME,
        "-czf",
        path.join(directory, "media.tar.gz"),
        "-C",
        mediaRoot,
        ".",
      ],
      { env: process.env, signal, watchFile: path.join(directory, "media.tar.gz") },
    );
    stage = "compare";
    const after = await canonicalInventory(client, mediaRoot, signal);
    if (canonicalHash(inventory) !== canonicalHash(after)) throw Error("Backup source changed");
    const f = await open(path.join(directory, "inventory.json"), "wx", 0o600);
    await f.writeFile(JSON.stringify(inventory));
    await f.close();
    return { directory, cleanup, inventory };
  } catch (error) {
    await cleanup().catch(() => {
      throw Error("Backup capture cleanup failed");
    });
    throw Error("Backup capture failed: " + stage);
  }
}

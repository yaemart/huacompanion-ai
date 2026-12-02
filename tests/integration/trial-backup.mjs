import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { mkdtemp, mkdir, symlink, writeFile, readFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import pg from "pg";
import sharp from "sharp";
import { fileURLToPath } from "node:url";
import { main } from "../../scripts/trial-backup-runtime.mjs";
import { backupStore } from "../../scripts/lib/trial-backup-store.mjs";
import { canonicalInventory, runPrivate } from "../../scripts/lib/trial-backup-bundle.mjs";
import { canonicalHash } from "../../scripts/lib/trial-backup-config.mjs";
import { checkLatestBackup } from "../../scripts/lib/trial-backup-check.mjs";

// No supplied database URLs, existing clusters or remote object stores are used.
const root = fileURLToPath(new URL("../..", import.meta.url));
const drillID = "0123456789abcdef";
const drillBucket = "huacompanion-trial-drill-" + drillID;
const bin = process.env.PG_BINDIR || "/opt/homebrew/opt/postgresql@15/bin";
const socketDirectory = await mkdtemp(path.join(os.tmpdir(), "hua-backup-pg-"));
const work = await mkdtemp(path.join(root, ".local/backup-integration-"));
const run = (name, args, options = {}) =>
  execFileSync(path.join(bin, name), args, { timeout: 180000, stdio: "pipe", ...options });
const listen = (server) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
const close = (server) =>
  new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
const freePort = async () => {
  const s = http.createServer();
  const p = await listen(s);
  await close(s);
  return p;
};
let app;
let cluster = false;
const objects = new Map();
let corrupt = false;
let signed = 0;
let wrongBucket = 0;
const s3 = http.createServer(async (req, res) => {
  if (!req.headers.authorization?.startsWith("AWS4-HMAC-SHA256")) {
    res.writeHead(403);
    res.end();
    return;
  }
  signed++;
  if (
    decodeURIComponent(new URL(req.url, "http://fixture").pathname.split("/")[1]) !== drillBucket
  ) {
    wrongBucket++;
    res.writeHead(403);
    res.end();
    return;
  }
  const key = decodeURIComponent(
    new URL(req.url, "http://fixture").pathname.split("/").slice(2).join("/"),
  );
  if (req.method === "PUT") {
    if (req.headers["if-none-match"] === "*" && objects.has(key)) {
      res.writeHead(412);
      res.end();
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    objects.set(key, Buffer.concat(chunks));
    res.setHeader("ETag", '"fixture"');
    res.end();
    return;
  }
  const bytes = objects.get(key);
  if (!bytes) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.setHeader("Content-Length", bytes.length);
  if (req.method === "HEAD") res.end();
  else if (corrupt && key.endsWith("database.dump")) res.end(Buffer.alloc(bytes.length));
  else res.end(bytes);
});
const s3Port = await listen(s3);
const dbPort = await freePort();
const webPort = await freePort();
const url = `postgresql://${encodeURIComponent(os.userInfo().username)}@127.0.0.1:${dbPort}/backup_source`;
const sourceSHA = "a".repeat(40);
const env = {
  ...process.env,
  PATH: bin + path.delimiter + process.env.PATH,
  APP_ENV: "trial",
  NODE_ENV: "production",
  APP_URL: "https://trial.example.invalid",
  PORT: String(webPort),
  DATABASE_URL: url,
  PAYLOAD_SECRET: randomBytes(32).toString("hex"),
  SITE_LOCALES: "en,zh",
  SEARCH_ENGINE_INDEXING: "false",
  INTAKE_ENABLED: "false",
  TRIAL_ACCESS_REQUIRED: "true",
  TRIAL_ACCESS_USER: "trial",
  TRIAL_ACCESS_PASSWORD: randomBytes(32).toString("hex"),
  TRIAL_WORKERS_ENABLED: "false",
  WORKFLOW_MAIL_ENABLED: "false",
  BUSINESS_AI_ENABLED: "false",
  SUPPORT_CALL_AI_ENABLED: "false",
  VISA_CHECKER_ENABLED: "false",
  TRIAL_BACKUP_ENABLED: "true",
  TRIAL_BACKUP_SOURCE_SHA: sourceSHA,
  RENDER_GIT_COMMIT: sourceSHA,
  TRIAL_BACKUP_R2_ENDPOINT: "https://" + "b".repeat(32) + ".r2.cloudflarestorage.com",
  TRIAL_BACKUP_BUCKET: drillBucket,
  TRIAL_BACKUP_DRILL_ID: drillID,
  TRIAL_BACKUP_R2_ACCESS_KEY_ID: "fixture",
  TRIAL_BACKUP_R2_SECRET_ACCESS_KEY: "fixture",
  TRIAL_BACKUP_SCHEDULE_ENABLED: "false",
  NEXT_TELEMETRY_DISABLED: "1",
  BOOTSTRAP_ADMIN_EMAIL: "backup@example.invalid",
  BOOTSTRAP_ADMIN_PASSWORD: randomBytes(24).toString("hex"),
};
const originalCwd = process.cwd();
const fixtureConfig = {
  endpoint: `http://127.0.0.1:${s3Port}`,
  bucket: drillBucket,
  accessKeyId: "fixture",
  secretAccessKey: "fixture",
};
const readStore = backupStore(fixtureConfig, true);
try {
  assert.match(run("pg_dump", ["--version"]).toString(), / 15\./);
  run("initdb", ["-D", path.join(work, "pgdata"), "-A", "trust", "--no-locale", "-E", "UTF8"]);
  run("pg_ctl", [
    "-D",
    path.join(work, "pgdata"),
    "-l",
    path.join(work, "pg.log"),
    "-o",
    `-h 127.0.0.1 -p ${dbPort} -k ${socketDirectory}`,
    "-w",
    "start",
  ]);
  cluster = true;
  run("createdb", ["-h", "127.0.0.1", "-p", String(dbPort), "backup_source"]);
  execFileSync(process.execPath, ["node_modules/payload/bin.js", "migrate"], {
    cwd: root,
    env,
    timeout: 180000,
    stdio: "pipe",
  });
  execFileSync(process.execPath, ["--import", "tsx", "scripts/bootstrap-admin.ts", "--apply"], {
    cwd: root,
    env,
    timeout: 60000,
    stdio: "pipe",
  });
  for (const name of [
    ".next",
    "node_modules",
    "src",
    "scripts",
    "public",
    "package.json",
    "next.config.mjs",
    "tsconfig.json",
  ])
    await symlink(path.join(root, name), path.join(work, name));
  await mkdir(path.join(work, ".local/content-media"), { recursive: true, mode: 0o700 });
  process.chdir(work);
  app = await main(env, {
    createStore: (config) => backupStore({ ...config, endpoint: fixtureConfig.endpoint }),
    bindHost: "127.0.0.1",
  });
  const headers = {
    authorization: "Basic " + Buffer.from("trial:" + env.TRIAL_ACCESS_PASSWORD).toString("base64"),
    origin: env.APP_URL,
    host: "trial.example.invalid",
  };
  const base = `http://127.0.0.1:${webPort}`;
  const login = await fetch(base + "/api/staff/login", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      email: env.BOOTSTRAP_ADMIN_EMAIL,
      password: env.BOOTSTRAP_ADMIN_PASSWORD,
    }),
  });
  assert.equal(login.status, 200, "staff login HTTP status");
  headers.cookie = login.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const image = await sharp({ create: { width: 2, height: 2, channels: 3, background: "white" } })
    .png()
    .toBuffer();
  const upload = await fetch(base + "/api/content-media", {
    method: "POST",
    headers: { ...headers, "x-image-alt": "synthetic", "x-image-rights": "generated-test" },
    body: image,
  });
  assert.equal(upload.status, 200, "media upload HTTP status");
  const id = (await upload.json()).id;
  assert.equal((await fetch(base + `/api/content-media/${id}`, { headers })).status, 200);
  await app.runOnce();
  const verified = await checkLatestBackup(readStore);
  assert.equal(verified.ok, true);
  const latest = JSON.parse((await readStore.get("latest.json")).toString());
  const priorIndex = await readStore.get("latest.json");
  const manifest = JSON.parse((await readStore.get(latest.batch + "/complete.json")).toString());
  const restore = path.join(work, "restore");
  await mkdir(restore, { mode: 0o700 });
  for (const name of Object.keys(manifest.files))
    await writeFile(path.join(restore, name), await readStore.get(latest.batch + "/" + name));
  run("createdb", ["-h", "127.0.0.1", "-p", String(dbPort), "backup_restore"]);
  run("pg_restore", [
    "--exit-on-error",
    "--no-owner",
    "--no-acl",
    "-h",
    "127.0.0.1",
    "-p",
    String(dbPort),
    "-d",
    "backup_restore",
    path.join(restore, "database.dump"),
  ]);
  const mediaRoot = path.join(restore, "media");
  await mkdir(mediaRoot);
  await runPrivate("tar", ["-xzf", path.join(restore, "media.tar.gz"), "-C", mediaRoot]);
  const restored = new pg.Client({
    connectionString: url.replace("backup_source", "backup_restore"),
  });
  await restored.connect();
  try {
    assert.equal(
      canonicalHash(await canonicalInventory(restored, mediaRoot)),
      canonicalHash(JSON.parse(await readFile(path.join(restore, "inventory.json"), "utf8"))),
    );
  } finally {
    await restored.end();
  }
  // Legacy Compose v1 inventories must keep their original byte-hash algorithm.
  const legacyClient = new pg.Client({ connectionString: url });
  await legacyClient.connect();
  try {
    const rows = await legacyClient.query(
      "SELECT to_jsonb(t) AS row FROM public.content_media t ORDER BY to_jsonb(t)::text",
    );
    const hash = createHash("sha256");
    for (const { row } of rows.rows) hash.update(JSON.stringify(row) + "\n");
    const legacy = JSON.parse(
      execFileSync(process.execPath, [path.join(root, "scripts/backup-inventory.mjs")], {
        cwd: work,
        env,
        stdio: "pipe",
      }).toString(),
    );
    assert.equal(legacy.tables.content_media.sha256, hash.digest("hex"), "legacy Compose v1 hash");
    assert.equal(
      Object.keys(legacy.media).some((key) => key.startsWith(".backup-ops")),
      false,
    );
  } finally {
    await legacyClient.end();
  }
  // Readback corruption must retain the previous complete index and restore serving state.
  corrupt = true;
  await app.runOnce();
  corrupt = false;
  assert.deepEqual(await readStore.get("latest.json"), priorIndex);
  assert.equal((await fetch(base + "/api/health")).status, 200);
  assert.equal((await fetch(base + "/admin")).status, 401);
  assert.equal((await fetch(base + `/api/content-media/${id}`, { headers })).status, 200);
  const stranger = new pg.Client({ connectionString: url });
  await stranger.connect();
  try {
    await app.runOnce();
    assert.deepEqual(await readStore.get("latest.json"), priorIndex);
  } finally {
    await stranger.end();
  }
  await app.stop();
  // A fresh instance can reopen persisted state and serve after the previous maintenance window.
  app = await main(env, {
    createStore: (config) => backupStore({ ...config, endpoint: fixtureConfig.endpoint }),
    bindHost: "127.0.0.1",
  });
  assert.equal((await fetch(base + "/admin")).status, 401);
  await app.stop();
  app = undefined;
  // Readiness failure during resume must terminate nonzero, not leave health=200 forever.
  const fatalCode = `import { main } from ${JSON.stringify(path.join(root, "scripts/trial-backup-runtime.mjs"))};
    import { nextSupervisor } from ${JSON.stringify(path.join(root, "scripts/lib/trial-backup-gateway.mjs"))};
    import { backupStore } from ${JSON.stringify(path.join(root, "scripts/lib/trial-backup-store.mjs"))};
    const app = await main(process.env, { bindHost: '127.0.0.1',
      createStore: config => backupStore({ ...config, endpoint: ${JSON.stringify(fixtureConfig.endpoint)} }),
      createNext: options => { const real=nextSupervisor(options); let starts=0;
        return { ...real, start: async () => { if(starts++) throw Error('test readiness failure'); return real.start(); } }; } });
    await app.runOnce();`;
  let fatalExit;
  try {
    execFileSync(process.execPath, ["--input-type=module", "-e", fatalCode], {
      cwd: work,
      env,
      timeout: 60000,
      stdio: "pipe",
    });
  } catch (error) {
    fatalExit = error.status;
  }
  assert.equal(fatalExit, 1, "resume readiness failure exits supervisor nonzero");
  assert.ok(signed > 10);
  assert.equal(wrongBucket, 0);
  console.log(
    "PASS isolated PG15 paired restore, signed local S3 roundtrip, real Next login/media, corrupt-upload recovery",
  );
} catch (error) {
  // Child errors may contain environment or credential-bearing URLs; never emit raw captured output.
  console.error("FAIL isolated backup integration at " + (error.code || error.name));
  console.error(
    error.stack
      ?.split("\n")
      .filter((line) => line.trim().startsWith("at file:"))
      .join("\n"),
  );
  if (typeof error.actual === "number")
    console.error("HTTP actual/expected", error.actual, error.expected);
  throw Error("Isolated backup integration failed");
} finally {
  await app?.stop();
  readStore.close();
  await close(s3);
  process.chdir(originalCwd);
  if (cluster) run("pg_ctl", ["-D", path.join(work, "pgdata"), "-m", "fast", "-w", "stop"]);
  await rm(work, { recursive: true, force: true });
  await rm(socketDirectory, { recursive: true, force: true });
}

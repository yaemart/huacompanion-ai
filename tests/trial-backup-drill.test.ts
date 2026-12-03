import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import { once } from "node:events";
import { backupConfig } from "../scripts/lib/trial-backup-config.mjs";
import { backupStore } from "../scripts/lib/trial-backup-store.mjs";

const originalBucket = "huacompanion-trial-backups";
const drillID = "0123456789abcdef";
const drillBucket = "huacompanion-trial-drill-" + drillID;
const endpoint = "https://" + "b".repeat(32) + ".r2.cloudflarestorage.com";
const writerEnv = {
  APP_ENV: "trial",
  TRIAL_WORKERS_ENABLED: "false",
  TRIAL_BACKUP_SOURCE_SHA: "a".repeat(40),
  RENDER_GIT_COMMIT: "a".repeat(40),
  TRIAL_BACKUP_BUCKET: originalBucket,
  TRIAL_BACKUP_R2_ENDPOINT: endpoint,
  TRIAL_BACKUP_R2_ACCESS_KEY_ID: "fixture-id",
  TRIAL_BACKUP_R2_SECRET_ACCESS_KEY: "fixture-secret",
};
const checkerEnv = {
  TRIAL_BACKUP_BUCKET: originalBucket,
  TRIAL_BACKUP_CHECK_ENDPOINT: endpoint,
  TRIAL_BACKUP_CHECK_ACCESS_KEY_ID: "fixture-id",
  TRIAL_BACKUP_CHECK_SECRET_ACCESS_KEY: "fixture-secret",
};
const modes = [
  { env: writerEnv, check: false },
  { env: checkerEnv, check: true },
];
const drill = {
  TRIAL_BACKUP_DRILL_ID: drillID,
  TRIAL_BACKUP_BUCKET: drillBucket,
  TRIAL_BACKUP_SCHEDULE_ENABLED: "false",
};

test("default writer and checker accept only the original bucket without a drill ID", () => {
  for (const mode of modes) {
    assert.equal(backupConfig(mode.env, mode.check).bucket, originalBucket);
    assert.equal(
      backupConfig({ ...mode.env, TRIAL_BACKUP_SCHEDULE_ENABLED: "true" }, mode.check).bucket,
      originalBucket,
    );
    for (const bucket of [drillBucket, "arbitrary-bucket", originalBucket + "/drill"])
      assert.throws(() => backupConfig({ ...mode.env, TRIAL_BACKUP_BUCKET: bucket }, mode.check));
  }
});

test("explicit matching drill ID selects the isolated bucket for writer and checker", () => {
  for (const mode of modes)
    assert.equal(backupConfig({ ...mode.env, ...drill }, mode.check).bucket, drillBucket);
});

test("empty, malformed and non-string drill IDs fail closed without leaking values", () => {
  for (const mode of modes) {
    for (const id of [
      "",
      " ",
      "ABCDEF0123456789",
      "a".repeat(15),
      "a".repeat(17),
      drillID + "\n",
      drillID + "\r",
      drillID + "\u2028",
      null,
      1,
      {},
    ])
      assert.throws(
        () =>
          backupConfig(
            {
              ...mode.env,
              ...drill,
              TRIAL_BACKUP_DRILL_ID: id,
              TRIAL_BACKUP_BUCKET: "huacompanion-trial-drill-" + String(id),
            },
            mode.check,
          ),
        /TRIAL_BACKUP_DRILL_ID/,
      );
    const secret = "private-value/../original";
    assert.throws(
      () => backupConfig({ ...mode.env, TRIAL_BACKUP_DRILL_ID: secret }, mode.check),
      (error: Error) =>
        error.message.includes("TRIAL_BACKUP_DRILL_ID") && !error.message.includes(secret),
    );
  }
});

test("a drill ID rejects the original bucket and every mismatched drill bucket", () => {
  for (const mode of modes)
    for (const bucket of [
      originalBucket,
      "huacompanion-trial-drill-" + "f".repeat(16),
      drillBucket + "/prefix",
      drillBucket.toUpperCase(),
      "arbitrary-bucket",
    ])
      assert.throws(() =>
        backupConfig({ ...mode.env, ...drill, TRIAL_BACKUP_BUCKET: bucket }, mode.check),
      );
});

test("drill writer and checker require explicitly disabled daily scheduling", () => {
  for (const mode of modes)
    for (const value of [undefined, "", "true", "False", false])
      assert.throws(() =>
        backupConfig({ ...mode.env, ...drill, TRIAL_BACKUP_SCHEDULE_ENABLED: value }, mode.check),
      );
});

test("drill mode retains deployment validation and read-only checker secret isolation", () => {
  for (const patch of [
    { APP_ENV: "local" },
    { TRIAL_WORKERS_ENABLED: "true" },
    { RENDER_GIT_COMMIT: "c".repeat(40) },
    { TRIAL_BACKUP_R2_ENDPOINT: "https://private-value@evil.invalid" },
  ])
    assert.throws(() => backupConfig({ ...writerEnv, ...drill, ...patch }));
  for (const key of ["DATABASE_URL", "PAYLOAD_SECRET", "TRIAL_ACCESS_PASSWORD"])
    assert.throws(() => backupConfig({ ...checkerEnv, ...drill, [key]: "private-value" }, true));
});

test("signed SDK requests keep uploads, latest, reads and HEAD inside the drill bucket", async () => {
  const requests: { method: string | undefined; path: string; signed: boolean }[] = [];
  const objects = new Map<string, Buffer>();
  const server = http.createServer(async (req, res) => {
    const key = new URL(req.url!, "http://fixture").pathname;
    requests.push({
      method: req.method,
      path: key,
      signed: req.headers.authorization?.startsWith("AWS4-HMAC-SHA256") === true,
    });
    if (req.method === "PUT") {
      const chunks: Buffer[] = [];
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
    res.end(req.method === "HEAD" ? undefined : bytes);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  // The only endpoint override is this test-owned loopback fixture; all credentials are fictional.
  const localEndpoint = `http://127.0.0.1:${address.port}`;
  const writer = backupStore({
    ...backupConfig({ ...writerEnv, ...drill }),
    endpoint: localEndpoint,
  });
  const reader = backupStore(
    { ...backupConfig({ ...checkerEnv, ...drill }, true), endpoint: localEndpoint },
    true,
  );
  try {
    assert.ok("putIfAbsent" in writer && "putIndex" in writer);
    assert.equal("putIfAbsent" in reader, false);
    assert.equal("putIndex" in reader, false);
    const body = Buffer.from("synthetic-bundle");
    const index = Buffer.from('{"version":1}');
    const key = "auto/fixture/database.dump";
    await writer.putIfAbsent(key, body);
    await writer.putIndex(index);
    assert.deepEqual(await writer.get(key), body);
    assert.deepEqual(await reader.get("latest.json"), index);
    assert.equal((await reader.head(key)).bytes, body.length);
    assert.deepEqual(
      requests.map((r) => `${r.method} ${r.path}`),
      [
        `PUT /${drillBucket}/${key}`,
        `PUT /${drillBucket}/latest.json`,
        `GET /${drillBucket}/${key}`,
        `GET /${drillBucket}/latest.json`,
        `HEAD /${drillBucket}/${key}`,
      ],
    );
    assert.ok(requests.every((r) => r.signed));
    assert.equal(
      [...objects.keys()].some((k) => k.startsWith(`/${originalBucket}/`)),
      false,
    );
  } finally {
    writer.close();
    reader.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm, symlink } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { main, runCLI } from "../scripts/trial-backup-verify.mjs";

const endpoint = "https://" + "0".repeat(32) + ".r2.cloudflarestorage.com";
const env = {
  NODE_ENV: "test" as const,
  TRIAL_BACKUP_CHECK_ENDPOINT: endpoint,
  TRIAL_BACKUP_CHECK_ACCESS_KEY_ID: "fictional-reader-id",
  TRIAL_BACKUP_CHECK_SECRET_ACCESS_KEY: "fictional-reader-secret",
  TRIAL_BACKUP_BUCKET: "huacompanion-trial-backups",
};
const baseline = {
  version: 1,
  mode: "baseline",
  operationID: "B-test",
  endpoint,
  bucket: env.TRIAL_BACKUP_BUCKET,
  sourceSHA: "a".repeat(40),
};
const clock = () => new Date("2026-12-04T00:04:00.000Z");
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const cli = path.resolve("scripts/trial-backup-verify.mjs");

async function approval(
  value: unknown,
  run: (filename: string, directory: string) => Promise<void>,
) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "hua-reader-cli-"));
  const filename = path.join(directory, "approval.json");
  try {
    await writeFile(filename, JSON.stringify(value), { mode: 0o600 });
    await run(filename, directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("wrong approved account or bucket rejects before constructing a client", async () => {
  for (const patch of [
    { endpoint: "https://" + "1".repeat(32) + ".r2.cloudflarestorage.com" },
    { bucket: "other-bucket" },
    { endpoint: endpoint + "/wrong-path" },
    { endpoint: endpoint + "/?private=query" },
  ])
    await approval({ ...baseline, ...patch }, async (file) => {
      let clients = 0;
      await assert.rejects(
        main({
          args: ["--approval", file],
          env,
          makeStore: () => {
            clients++;
            throw Error("not reached");
          },
        }),
      );
      assert.equal(clients, 0);
    });
});

test("reader refuses inherited Web or executor secrets and drill identity before external work", async () => {
  await approval(baseline, async (file) => {
    for (const patch of [
      { DATABASE_URL: "secret-user-database" },
      { PAYLOAD_SECRET: "private-payload" },
      { TRIAL_ACCESS_PASSWORD: "private-trial" },
      { TRIAL_BACKUP_R2_ACCESS_KEY_ID: "writer-id" },
      { TRIAL_BACKUP_R2_SECRET_ACCESS_KEY: "writer-secret" },
      { TRIAL_BACKUP_DRILL_ID: "false" },
      {
        TRIAL_BACKUP_DRILL_ID: "a".repeat(16),
        TRIAL_BACKUP_SCHEDULE_ENABLED: "false",
        TRIAL_BACKUP_BUCKET: "huacompanion-trial-drill-" + "a".repeat(16),
      },
    ]) {
      let clients = 0;
      await assert.rejects(
        main({
          args: ["--approval", file],
          env: { ...env, ...patch },
          makeStore: () => {
            clients++;
            throw Error("not reached");
          },
        }),
        /^Error: Backup verification failed$/,
      );
      assert.equal(clients, 0);
    }
  });
});

test("incomplete, ambiguous or extra approval fields cannot create a client", async () => {
  for (const value of [
    null,
    [],
    { ...baseline, version: 2 },
    { ...baseline, mode: "restore" },
    { ...baseline, operationID: "\nprivate" },
    { ...baseline, sourceSHA: "bad" },
    { ...baseline, unexpected: true },
    { ...baseline, endpoint: undefined },
    { ...baseline, mode: "verify" },
    { ...baseline, lastSuccess: "2026-12-04T00:03:00.000Z" },
  ])
    await approval(value, async (file) => {
      let clients = 0;
      await assert.rejects(
        main({
          args: ["--approval", file],
          env,
          makeStore: () => {
            clients++;
            throw Error();
          },
        }),
      );
      assert.equal(clients, 0);
    });
});

test("duplicate approval members including escaped spellings reject before any client", async () => {
  for (const [key, first] of [
    ["endpoint", "https://" + "1".repeat(32) + ".r2.cloudflarestorage.com"],
    ["source\\u0053HA", "b".repeat(40)],
    ["mode", "verify"],
  ])
    await approval(baseline, async (file) => {
      const decoded = JSON.parse('"' + key + '"');
      const raw = JSON.stringify(baseline).replace(
        '"' + decoded + '":',
        '"' + key + '":' + JSON.stringify(first) + ',"' + decoded + '":',
      );
      await writeFile(file, raw, { mode: 0o600 });
      let clients = 0;
      await assert.rejects(
        main({
          args: ["--approval", file],
          env,
          makeStore: () => {
            clients++;
            throw Error("must not create");
          },
        }),
      );
      assert.equal(clients, 0);
    });
});

test("B0 closes its client before printing a normalized and redacted receipt", async () => {
  await approval({ ...baseline, endpoint: endpoint + "/" }, async (file) => {
    const events: string[] = [];
    const result = await main({
      args: ["--approval", file],
      env,
      now: clock,
      makeStore: (config, readOnly) => {
        assert.equal(config.endpoint, endpoint + "/");
        assert.equal(readOnly, true);
        events.push("construct");
        return {
          async get() {
            throw Object.assign(Error("private SDK request"), {
              name: "NoSuchKey",
              $metadata: { httpStatusCode: 404 },
            });
          },
          async head() {
            throw Error("unused");
          },
          close() {
            events.push("close");
          },
        };
      },
      write: (line) => {
        events.push("print");
        assert.equal(line.includes(endpoint), false);
        assert.equal(line.includes("fictional-reader-secret"), false);
        assert.equal(JSON.parse(line).present, false);
      },
    });
    assert.equal(result.ok, true);
    assert.deepEqual(events, ["construct", "close", "print"]);
  });
});

test("denied read, cancellation and failed close cannot print success", async () => {
  await approval(baseline, async (file) => {
    for (const closeFails of [false, true]) {
      let closed = 0;
      let printed = 0;
      await assert.rejects(
        main({
          args: ["--approval", file],
          env,
          makeStore: () => ({
            async get() {
              throw Object.assign(Error("private response"), {
                name: closeFails ? "NoSuchKey" : "AccessDenied",
                $metadata: { httpStatusCode: closeFails ? 404 : 403 },
              });
            },
            async head() {
              throw Error("unused");
            },
            close() {
              closed++;
              if (closeFails) throw Error("private close failure");
            },
          }),
          write: () => {
            printed++;
          },
        }),
        /^Error: Backup verification failed$/,
      );
      assert.equal(closed, 1);
      assert.equal(printed, 0);
    }
    let clients = 0;
    await assert.rejects(
      main({
        args: ["--approval", file],
        env,
        signal: AbortSignal.abort(),
        makeStore: () => {
          clients++;
          throw Error();
        },
      }),
    );
    assert.equal(clients, 0);
  });
});

test("CLI failure keeps safe original selection even when close fails and prints no success", async () => {
  const batch = "auto/20261204T000300000Z-" + "b".repeat(32);
  const index = Buffer.from(JSON.stringify({ version: 1, batch, sha256: "c".repeat(64) }));
  const record = {
    ...baseline,
    mode: "verify",
    b0: "2026-12-04T00:00:00.000Z",
    previousBatch: null,
    lastSuccess: "2026-12-04T00:03:00.000Z",
  };
  await approval(record, async (file) => {
    for (const closeFails of [false, true]) {
      let closed = 0;
      let printed = 0;
      await assert.rejects(
        main({
          args: ["--approval", file],
          env,
          now: clock,
          makeStore: () => ({
            async get(key: string) {
              if (key === "latest.json") return index;
              throw Error("private SDK text");
            },
            async head() {
              throw Error("unused");
            },
            close() {
              closed++;
              if (closeFails) throw Error("private close text");
            },
          }),
          write: () => {
            printed++;
          },
        }),
        (error: Error & { evidence?: { ok: boolean; batch: string; indexSHA256: string } }) => {
          assert.ok(error.evidence);
          assert.equal(error.evidence.ok, false);
          assert.equal(error.evidence.batch, batch);
          assert.equal(error.evidence.indexSHA256, digest(index));
          assert.equal(JSON.stringify(error.evidence).includes("private"), false);
          assert.equal(JSON.stringify(error.evidence).includes(endpoint), false);
          return true;
        },
      );
      assert.equal(closed, 1);
      assert.equal(printed, 0);
    }
  });
});

test("CLI exit path emits original failed evidence with nonzero status and no SDK text", async () => {
  const batch = "auto/20261204T000300000Z-" + "b".repeat(32);
  const index = Buffer.from(JSON.stringify({ version: 1, batch, sha256: "c".repeat(64) }));
  await approval(
    {
      ...baseline,
      mode: "verify",
      b0: "2026-12-04T00:00:00.000Z",
      previousBatch: null,
      lastSuccess: "2026-12-04T00:03:00.000Z",
    },
    async (file) => {
      const errors: string[] = [];
      const output: string[] = [];
      const status = await runCLI(
        {
          args: ["--approval", file],
          env,
          now: clock,
          makeStore: () => ({
            async get(key: string) {
              if (key === "latest.json") return index;
              throw Error("private SDK text");
            },
            async head() {
              throw Error("unused");
            },
            close() {},
          }),
          write: (line: string) => {
            output.push(line);
          },
        },
        (line: string) => {
          errors.push(line);
        },
      );
      assert.equal(status, 1);
      assert.deepEqual(output, []);
      assert.equal(errors.length, 2);
      assert.equal(JSON.parse(errors[0]).ok, false);
      assert.equal(JSON.parse(errors[0]).batch, batch);
      assert.equal(JSON.parse(errors[0]).indexSHA256, digest(index));
      assert.equal(errors[1], "Backup verification failed");
      assert.equal(errors.join().includes("private SDK"), false);
      assert.equal(errors.join().includes(endpoint), false);
    },
  );
});

test("real CLI orchestration verifies payloads and leaves the original operation record unchanged", async () => {
  const batch = "auto/20261204T000300000Z-" + "b".repeat(32);
  const manifest = {
    version: 1,
    batch,
    sourceSHA: baseline.sourceSHA,
    startedAt: "2026-12-04T00:01:00.000Z",
    capturedAt: "2026-12-04T00:02:00.000Z",
    completedAt: "2026-12-04T00:03:00.000Z",
    files: {},
  };
  const objects = new Map<string, Buffer>();
  for (const name of ["database.dump", "media.tar.gz", "inventory.json"]) {
    const bytes = Buffer.from("fictional-" + name);
    objects.set(batch + "/" + name, bytes);
    Object.assign(manifest.files, { [name]: { bytes: bytes.length, sha256: digest(bytes) } });
  }
  const complete = Buffer.from(JSON.stringify(manifest));
  objects.set(batch + "/complete.json", complete);
  objects.set(
    "latest.json",
    Buffer.from(JSON.stringify({ version: 1, batch, sha256: digest(complete) })),
  );
  const record = {
    ...baseline,
    mode: "verify",
    b0: "2026-12-04T00:00:00.000Z",
    previousBatch: null,
    lastSuccess: manifest.completedAt,
  };
  await approval(record, async (file) => {
    const before = await readFile(file);
    let closed = 0;
    const writes: string[] = [];
    const options = {
      args: ["--approval", file],
      env,
      now: clock,
      makeStore: () => ({
        async get(key: string) {
          return Buffer.from(objects.get(key)!);
        },
        async head(key: string) {
          return { bytes: objects.get(key)!.length };
        },
        close() {
          closed++;
        },
      }),
      write: (line: string) => writes.push(line),
    };
    for (let retry = 0; retry < 2; retry++) assert.equal((await main(options)).ok, true);
    assert.equal(closed, 2);
    assert.equal(writes.length, 2);
    assert.equal(JSON.stringify(JSON.parse(writes[0])).includes("fictional-database"), false);
    assert.equal(JSON.parse(writes[0]).batch, batch);
    assert.equal((await readFile(file)).equals(before), true);
  });
});

test("unknown arguments, relative paths, links and oversized inputs perform no external work", async () => {
  await approval(baseline, async (file, directory) => {
    const linked = path.join(directory, "linked.json");
    await symlink(file, linked);
    const tooLarge = path.join(directory, "large.json");
    await writeFile(tooLarge, Buffer.alloc(16385));
    for (const args of [
      [],
      ["--approval", "relative.json"],
      ["--approval", file, "--force"],
      ["--restore", file],
      ["--approval", linked],
      ["--approval", tooLarge],
    ]) {
      let clients = 0;
      await assert.rejects(
        main({
          args,
          env,
          makeStore: () => {
            clients++;
            throw Error();
          },
        }),
      );
      assert.equal(clients, 0);
    }
  });
});

test("a FIFO approval with no writer is rejected without blocking the native CLI", async () => {
  await approval(baseline, async (_file, directory) => {
    const fifo = path.join(directory, "unwritten.fifo");
    assert.equal(
      spawnSync("mkfifo", [fifo], { env: { NODE_ENV: "test", PATH: process.env.PATH } }).status,
      0,
    );
    const result = spawnSync(process.execPath, [cli, "--approval", fifo], {
      env: { NODE_ENV: "test", PATH: process.env.PATH },
      encoding: "utf8",
      timeout: 3000,
      killSignal: "SIGKILL",
    });
    assert.equal(result.status, 1, "non-file approval must fail before waiting for a FIFO writer");
    assert.equal(result.signal, null);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr.trim(), "Backup verification failed");
  });
});

test("native CLI rejects invalid input with nonzero exit and no credential output", async () => {
  await approval(baseline, async (file, directory) => {
    const result = spawnSync(process.execPath, [cli, "--approval", file], {
      cwd: directory,
      env: {
        NODE_ENV: "test",
        PATH: process.env.PATH,
        TRIAL_BACKUP_CHECK_SECRET_ACCESS_KEY: "private-canary",
      },
      encoding: "utf8",
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr.trim(), "Backup verification failed");
    assert.equal((result.stdout + result.stderr).includes("private-canary"), false);
  });
});

test("importing the standalone entry never auto-loads a neighboring dotenv file", async () => {
  await approval(baseline, async (_file, directory) => {
    await writeFile(path.join(directory, ".env"), "READER_ENV_CANARY=must-not-load\n", {
      mode: 0o600,
    });
    const code = `await import(${JSON.stringify(pathToFileURL(cli).href)}); console.log(process.env.READER_ENV_CANARY ?? 'absent')`;
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
      cwd: directory,
      env: { NODE_ENV: "test", PATH: process.env.PATH },
      encoding: "utf8",
    });
    assert.equal(result.status, 0);
    assert.equal(result.stdout.trim(), "absent");
    assert.equal(result.stderr, "");
  });
});

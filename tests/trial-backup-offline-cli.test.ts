import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { offlineFixture } from "./helpers/offline-backup-fixture.mjs";
import { main as materializeCLI } from "../scripts/backup-materialize.mjs";
import { main as restoreCLI } from "../scripts/backup-restore.mjs";
import { runOffline } from "../scripts/lib/offline-backup-process.mjs";

test("offline CLIs reject credentials, PG overrides and arbitrary connection targets", async () => {
  for (const env of [
    { DATABASE_URL: "postgresql://forbidden.invalid/private" },
    { PGHOST: "forbidden.invalid" },
    { AWS_SECRET_ACCESS_KEY: "synthetic-only" },
    { TRIAL_BACKUP_CHECK_ENDPOINT: "https://forbidden.invalid" },
    { PAYLOAD_SECRET: "synthetic-only" },
  ]) {
    await assert.rejects(materializeCLI([], { NODE_ENV: "test", ...env }));
    await assert.rejects(restoreCLI([], { NODE_ENV: "test", ...env }));
  }
  await assert.rejects(
    restoreCLI(["--url", "postgresql://forbidden.invalid"], { NODE_ENV: "test" }),
  );
});

test("materialize real CLI ignores neighboring dotenv and seals only fixture inputs", async () => {
  const f = await offlineFixture();
  try {
    await writeFile(path.join(f.parent, ".env"), "DATABASE_URL=postgresql://forbidden.invalid\n");
    const script = path.resolve("scripts/backup-materialize.mjs");
    const child = spawn(
      process.execPath,
      [script, "--approval", f.approval, "--input", f.root, "--parent", f.parent],
      { cwd: f.parent, env: { NODE_ENV: "test", PATH: path.dirname(process.execPath) } },
    );
    let output = "";
    let error = "";
    child.stdout.on("data", (b) => {
      output += b;
    });
    child.stderr.on("data", (b) => {
      error += b;
    });
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    assert.equal(code, 0, error);
    const result = JSON.parse(output);
    assert.equal(result.receipt.batch, f.batch);
    assert.equal((await readFile(path.join(result.directory, "COMPLETE"))).length, 64);
  } finally {
    await rm(f.parent, { recursive: true, force: true });
  }
});

test("offline child runner waits for interrupted owned command to close", async () => {
  const signal = AbortSignal.timeout(100);
  await assert.rejects(
    runOffline(process.execPath, ["-e", "setInterval(()=>{},1000)"], {
      env: {},
      signal,
    }),
  );
});

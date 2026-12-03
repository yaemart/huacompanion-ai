import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  rmSync,
  symlinkSync,
  mkdtempSync,
  readFileSync,
  lstatSync,
  realpathSync,
} from "node:fs";
import { resolve, join } from "node:path";
import {
  captureCrmAccessRestore,
  restoreCrmAccess,
} from "../scripts/lib/customer-access-restore.mjs";
mkdirSync(resolve(".local"), { mode: 0o700, recursive: true });
assert.equal(lstatSync(resolve(".local")).isDirectory(), true);
assert.equal(realpathSync(resolve(".local")), resolve(".local"));
const sourceURL = "postgresql://crm_owner:fictional@127.0.0.1:55443/hua_crm_test_" + "a".repeat(32);
const targetURL = sourceURL.replace("a".repeat(32), "b".repeat(32));
function input() {
  const runID = randomBytes(16).toString("hex");
  return { sourceURL, targetURL, runID, root: resolve(".local/crm-access-restore-" + runID) };
}
for (const target of [
  targetURL.replace("127.0.0.1", "example.invalid"),
  targetURL.replace("55443", "55442"),
  targetURL.replace("hua_crm_test_" + "b".repeat(32), "hua_demo"),
  targetURL + "?sslmode=disable",
])
  test(
    "restore rejects non-runner target before connection: " + new URL(target).pathname,
    async () => {
      await assert.rejects(
        () => captureCrmAccessRestore({ ...input(), targetURL: target }),
        /dedicated loopback cluster/,
      );
    },
  );
test("restore rejects its source as target before creating any archive", async () => {
  await assert.rejects(
    () => captureCrmAccessRestore({ ...input(), targetURL: sourceURL }),
    /different/,
  );
});
test("restore cannot adopt another random source database", async () => {
  const saved = process.env.DATABASE_URL;
  process.env.DATABASE_URL = sourceURL;
  try {
    await assert.rejects(
      () => captureCrmAccessRestore({ ...input(), sourceURL: targetURL, targetURL: sourceURL }),
      /runner source/,
    );
  } finally {
    if (saved === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved;
  }
});
test("restore refuses default and arbitrary artifact paths", async () => {
  const saved = process.env.DATABASE_URL;
  process.env.DATABASE_URL = sourceURL;
  try {
    for (const root of [resolve("public/media"), resolve(".local"), "/tmp/arbitrary"])
      await assert.rejects(
        () => captureCrmAccessRestore({ ...input(), root }),
        /Private restore path/,
      );
  } finally {
    if (saved === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved;
  }
});
test("restore rejects symlink run root without following it", async () => {
  const saved = process.env.DATABASE_URL;
  process.env.DATABASE_URL = sourceURL;
  const options = input(),
    real = options.root + "-real";
  mkdirSync(real, { mode: 0o700 });
  symlinkSync(real, options.root);
  try {
    await assert.rejects(() => captureCrmAccessRestore(options), /Private restore path/);
  } finally {
    rmSync(options.root);
    rmSync(real, { recursive: true });
    if (saved === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved;
  }
});
test("restore requires the original process-held capture proof", async () => {
  await assert.rejects(() => restoreCrmAccess(input(), { manifestHash: "0".repeat(64) }), /proof/);
});

test("private subprocess consumes the verified bytes rather than reopening an archive path", async () => {
  const { runPrivate } = await import("../scripts/lib/trial-backup-bundle.mjs");
  const root = mkdtempSync(resolve(".local/restore-stream-unit-"));
  const output = join(root, "result");
  try {
    await runPrivate(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], {
      input: Buffer.from("pinned restore bytes"),
      output,
    });
    assert.equal(readFileSync(output, "utf8"), "pinned restore bytes");
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("private subprocess rejects invalid input before starting the command", async () => {
  const { runPrivate } = await import("../scripts/lib/trial-backup-bundle.mjs");
  await assert.rejects(
    () =>
      runPrivate(process.execPath, ["-e", "process.exit(0)"], {
        input: "not verified bytes",
      }),
    /Backup input rejected/,
  );
});
test("restore context fields are primitive strings before any path or connection use", async () => {
  const o = input();
  for (const field of ["sourceURL", "targetURL", "root", "runID"] as const)
    await assert.rejects(
      () => captureCrmAccessRestore({ ...o, [field]: { toString: () => o[field] } }),
      /Restore input rejected/,
    );
});

test("private subprocess waits for closed child after input failure", async () => {
  const { runPrivate } = await import("../scripts/lib/trial-backup-bundle.mjs");
  const root = mkdtempSync(resolve(".local/restore-close-unit-"));
  const marker = join(root, "closed");
  try {
    await assert.rejects(() =>
      runPrivate(
        process.execPath,
        [
          "-e",
          "process.on('SIGTERM',()=>setTimeout(()=>{require('fs').writeFileSync(process.argv[1],'closed');process.exit(1)},150));require('fs').closeSync(0);setTimeout(()=>{},3000)",
          marker,
        ],
        { input: Buffer.alloc(8 * 1024 * 1024), signal: AbortSignal.timeout(5000) },
      ),
    );
    assert.equal(readFileSync(marker, "utf8"), "closed");
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 300));
    rmSync(root, { recursive: true });
  }
});

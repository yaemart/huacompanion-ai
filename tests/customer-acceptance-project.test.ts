import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  acceptanceProject,
  cleanupAcceptanceProject,
} from "./helpers/customer-acceptance-project.mjs";

test("acceptance project excludes even tracked dotenv and real upload files from Next loading", () => {
  const original = process.cwd(),
    nextEnv = resolve("node_modules/@next/env");
  const root = mkdtempSync(join(tmpdir(), "hua-d4c-project-"));
  const originalCI = process.env.GITHUB_ACTIONS;
  try {
    for (const dir of ["src", "node_modules", "media", "public"])
      mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, "src/test.ts"), "export const fictional = true;\n");
    writeFileSync(join(root, "package.json"), '{"private":true}');
    writeFileSync(join(root, ".env"), "D4C_FORBIDDEN_CANARY=fictional-only\n");
    writeFileSync(join(root, ".env.production.local"), "D4C_FORBIDDEN_CANARY=second\n");
    writeFileSync(join(root, "media/private.txt"), "fictional-upload");
    writeFileSync(join(root, "node_modules/keep"), "locked dependencies");
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["add", "src", "package.json", ".env", ".env.production.local", "media"], {
      cwd: root,
    });
    writeFileSync(
      join(root, "public/untracked-private.txt"),
      "fictional untracked sensitive material",
    );
    writeFileSync(join(root, "src/untracked.ts"), "export const unreviewed = true;\n");
    process.chdir(root);
    process.env.GITHUB_ACTIONS = "true";
    const app = acceptanceProject();
    assert.throws(() => readFileSync(join(app, "public/untracked-private.txt")), {
      code: "ENOENT",
    });
    assert.equal(
      readFileSync(join(app, "src/test.ts"), "utf8"),
      "export const fictional = true;\n",
    );
    assert.equal(
      readFileSync(join(app, "src/untracked.ts"), "utf8"),
      "export const unreviewed = true;\n",
    );
    const script =
      "const x=require(process.argv[1]).loadEnvConfig(process.cwd());console.log(JSON.stringify({files:x.loadedEnvFiles.length,canary:process.env.D4C_FORBIDDEN_CANARY??null}))";
    const result = execFileSync(process.execPath, ["-e", script, nextEnv], {
      cwd: app,
      encoding: "utf8",
      env: { PATH: process.env.PATH, NODE_ENV: "production" },
    });
    assert.deepEqual(JSON.parse(result.trim()), { files: 0, canary: null });
    assert.throws(() => readFileSync(join(app, "media/private.txt")), { code: "ENOENT" });
    mkdirSync(join(app, ".next"));
    writeFileSync(join(app, ".next/cache"), "fictional build cache");
    writeFileSync(join(app, ".local/d4c-next.log"), "fictional private log");
    const peer = join(root, ".local/d4c-app-peer");
    mkdirSync(peer);
    writeFileSync(join(peer, "keep"), "unrelated task");
    assert.throws(() => cleanupAcceptanceProject(peer), /ownership/);
    const receipt = cleanupAcceptanceProject(app);
    assert.throws(() => readFileSync(join(app, ".next/cache")), { code: "ENOENT" });
    assert.equal(
      readFileSync(join(root, "src/test.ts"), "utf8"),
      "export const fictional = true;\n",
    );
    assert.equal(readFileSync(join(peer, "keep"), "utf8"), "unrelated task");
    assert.equal(readFileSync(join(root, "node_modules/keep"), "utf8"), "locked dependencies");
    assert.equal(readFileSync(receipt.log, "utf8"), "fictional private log");
    assert.equal(JSON.parse(readFileSync(receipt.report, "utf8")).removed, true);
    const before = readdirSync(join(root, ".local")).sort();
    symlinkSync(join(root, "media/private.txt"), join(root, "src/linked.ts"));
    execFileSync("git", ["add", "src/linked.ts"], { cwd: root });
    assert.throws(() => acceptanceProject(), /regular file/);
    assert.deepEqual(
      readdirSync(join(root, ".local")).sort(),
      before,
      "partial project creation cleans its own folder after failure",
    );
  } finally {
    if (originalCI === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = originalCI;
    process.chdir(original);
    rmSync(root, { recursive: true });
  }
});

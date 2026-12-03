import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { acceptanceProject } from "./helpers/customer-acceptance-project.mjs";

test("acceptance project excludes even tracked dotenv and real upload files from Next loading", () => {
  const original = process.cwd(),
    nextEnv = resolve("node_modules/@next/env");
  const root = mkdtempSync(join(tmpdir(), "hua-d4c-project-"));
  const originalCI = process.env.GITHUB_ACTIONS;
  try {
    for (const dir of ["src", "node_modules", "media"])
      mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, "src/test.ts"), "export const fictional = true;\n");
    writeFileSync(join(root, "package.json"), '{"private":true}');
    writeFileSync(join(root, ".env"), "D4C_FORBIDDEN_CANARY=fictional-only\n");
    writeFileSync(join(root, ".env.production.local"), "D4C_FORBIDDEN_CANARY=second\n");
    writeFileSync(join(root, "media/private.txt"), "fictional-upload");
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["add", "src", "package.json", ".env", ".env.production.local", "media"], {
      cwd: root,
    });
    process.chdir(root);
    process.env.GITHUB_ACTIONS = "true";
    const app = acceptanceProject();
    assert.equal(
      readFileSync(join(app, "src/test.ts"), "utf8"),
      "export const fictional = true;\n",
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
  } finally {
    if (originalCI === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = originalCI;
    process.chdir(original);
    rmSync(root, { recursive: true });
  }
});

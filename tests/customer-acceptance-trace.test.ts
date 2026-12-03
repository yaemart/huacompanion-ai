import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";

test("product gate tracing excludes private runtime directories and backup execution code", async () => {
  const { nodeFileTrace } = createRequire(import.meta.url)("next/dist/compiled/@vercel/nft");
  mkdirSync(resolve(".local"), { recursive: true });
  const root = mkdtempSync(resolve(".local/d4c-trace-"));
  try {
    mkdirSync(join(root, ".local"));
    writeFileSync(join(root, ".local/fictional-private.txt"), "fictional only");
    const control = join(root, "control.mjs");
    writeFileSync(control, "import {resolve} from 'node:path'; const path=resolve('.local');");
    const options = {
      base: process.cwd(),
      processCwd: root,
      ignore: ["**/node_modules/**", "**/db-types.ts"],
      readFile: async (file: string) => {
        try {
          const code = readFileSync(file, "utf8");
          return file.endsWith(".ts")
            ? ts.transpileModule(code, {
                compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
              }).outputText
            : code;
        } catch {
          return null;
        }
      },
    };
    const positive = await nodeFileTrace([control], options);
    assert.ok(
      [...positive.fileList].some((file) => String(file).endsWith("fictional-private.txt")),
    );
    const result = await nodeFileTrace([resolve("src/server/customer/access-release.ts")], options);
    const files = [...result.fileList].map(String);
    assert.ok(files.some((file) => file.endsWith("customer-access-identity.mjs")));
    assert.ok(!files.some((file) => file.includes("fictional-private.txt")));
    assert.ok(!files.some((file) => /customer-access-restore|trial-backup/.test(file)));
  } finally {
    rmSync(root, { recursive: true });
  }
});

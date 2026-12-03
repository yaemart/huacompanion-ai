import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  symlinkSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

export function acceptanceProject() {
  const root = realpathSync(".");
  mkdirSync(resolve(".local"), { recursive: true, mode: 0o700 });
  const target = mkdtempSync(resolve(".local/d4c-app-"));
  const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0");
  // New task files must accompany tracked sources before their first commit.
  const added = execFileSync("git", ["ls-files", "--others", "--exclude-standard", "-z"], {
    encoding: "utf8",
  }).split("\0");
  for (const file of new Set([...files, ...added])) {
    if (
      !file ||
      !(
        file.startsWith("src/") ||
        file.startsWith("scripts/") ||
        file.startsWith("tests/") ||
        file.startsWith("public/") ||
        [
          "package.json",
          "package-lock.json",
          "tsconfig.json",
          "next.config.mjs",
          "next-env.d.ts",
          "payload-types.ts",
          "postcss.config.mjs",
        ].includes(file)
      )
    )
      continue;
    if (!lstatSync(file).isFile()) throw Error("Acceptance source must be a regular file");
    mkdirSync(dirname(join(target, file)), { recursive: true });
    copyFileSync(file, join(target, file));
  }
  symlinkSync(join(root, "node_modules"), join(target, "node_modules"), "dir");
  mkdirSync(join(target, ".local"), { mode: 0o700 });
  if (existsSync(".local/crm"))
    symlinkSync(realpathSync(".local/crm"), join(target, ".local/crm"), "dir");
  else if (process.env.GITHUB_ACTIONS !== "true") throw Error("Local CRM cluster required");
  return target;
}

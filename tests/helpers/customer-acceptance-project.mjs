import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  symlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const owned = new Map();
function privateDirectory(path) {
  const st = lstatSync(path);
  if (!st.isDirectory() || st.uid !== process.getuid?.() || realpathSync(path) !== path)
    throw Error("Acceptance project ownership rejected");
  return st;
}
export function cleanupAcceptanceProject(target) {
  const proof = owned.get(target);
  if (!proof) throw Error("Acceptance project ownership rejected");
  const st = privateDirectory(target),
    parent = privateDirectory(join(proof.root, ".local"));
  if (st.dev !== proof.dev || st.ino !== proof.ino || parent.ino !== proof.parent)
    throw Error("Acceptance project ownership changed");
  const archive = join(proof.root, ".local/d4c-runs");
  mkdirSync(archive, { recursive: true, mode: 0o700 });
  privateDirectory(archive);
  const log = join(archive, basename(target) + ".log"),
    report = join(archive, basename(target) + ".json");
  const input = join(target, ".local/d4c-next.log");
  if (existsSync(input)) {
    if (!lstatSync(input).isFile()) throw Error("Acceptance log rejected");
    copyFileSync(input, log);
  } else
    writeFileSync(log, "No Next process log; startup did not reach the server.\n", { mode: 0o600 });
  rmSync(target, { recursive: true });
  owned.delete(target);
  writeFileSync(report, JSON.stringify({ project: basename(target), removed: true }), {
    mode: 0o600,
  });
  return { log, report };
}

export function acceptanceProject() {
  const root = realpathSync(".");
  mkdirSync(resolve(".local"), { recursive: true, mode: 0o700 });
  const parent = privateDirectory(resolve(".local"));
  const target = mkdtempSync(resolve(".local/d4c-app-"));
  const stamp = privateDirectory(target);
  owned.set(target, { root, dev: stamp.dev, ino: stamp.ino, parent: parent.ino });
  try {
    const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0");
    const untrackedSources = execFileSync(
      "git",
      ["ls-files", "--others", "--exclude-standard", "-z"],
      { encoding: "utf8" },
    )
      .split("\0")
      .filter(
        (file) =>
          file.startsWith("src/") || file.startsWith("scripts/") || file.startsWith("tests/"),
      );
    const files = [...new Set([...tracked, ...untrackedSources])];
    for (const file of files) {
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
  } catch (error) {
    cleanupAcceptanceProject(target);
    throw error;
  }
}

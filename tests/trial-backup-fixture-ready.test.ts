import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { access, mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
test("dump fixture registers cancellation before its readiness write can be observed", async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), "hua-dump-ready-"));
  const runID = randomBytes(16).toString("hex");
  const preload = path.join(work, "preload.mjs");
  await writeFile(
    path.join(work, "case.json"),
    JSON.stringify({ runID, scenario: "capture-delayed" }),
  );
  await writeFile(
    preload,
    `
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
const original = fs.writeFile;
fs.writeFile = async (...args) => {
  await original(...args);
  if (String(args[0]).endsWith('/capture-ready')) await new Promise(() => {});
};
syncBuiltinESMExports();
setInterval(() => {}, 1000);
`,
  );
  const child = spawn(
    process.execPath,
    [
      "--import",
      preload,
      path.resolve("tests/helpers/trial-backup-fault-process.mjs"),
      "dump",
      work,
      runID,
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let stderr = "";
  child.stderr.on("data", (b) => {
    stderr += b;
  });
  const exited = once(child, "exit");
  const observe = async (name: string) => {
    const deadline = Date.now() + 5000;
    while (
      !(await access(path.join(work, name)).then(
        () => true,
        () => false,
      ))
    ) {
      assert.equal(child.exitCode, null, stderr);
      assert.equal(child.signalCode, null, stderr);
      assert.ok(Date.now() < deadline, `missing ${name}: ${stderr}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  try {
    await observe("capture-ready");
    assert.equal(child.kill("SIGTERM"), true);
    await observe("capture-term");
    await writeFile(path.join(work, "release-capture"), "release");
    const result = await Promise.race([
      exited,
      new Promise((_, reject) => {
        const timer = setTimeout(() => reject(Error("fixture did not exit")), 5000);
        timer.unref();
      }),
    ]);
    assert.deepEqual(result, [0, null]);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exited;
    await rm(work, { recursive: true, force: true });
  }
});

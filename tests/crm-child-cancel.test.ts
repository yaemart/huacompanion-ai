import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { once } from "node:events";

test("actual async owner forwards SIGINT and waits for its child to exit", async () => {
  const helper = new URL("../scripts/lib/crm-run-child.mjs", import.meta.url).href;
  const leaf =
    "console.log(JSON.stringify({pid:process.pid}));setTimeout(()=>process.exit(9),15000)";
  const parent = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import {runCRMChild} from ${JSON.stringify(helper)};await runCRMChild(['-e',${JSON.stringify(leaf)}],{stdio:'inherit'});`,
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  const exited = once(parent, "exit");
  let pid = 0,
    output = "";
  parent.stdout.on("data", (chunk) => {
    output += String(chunk);
    if (output.includes("\n")) pid = JSON.parse(output.trim()).pid;
  });
  const alive = (id: number) => {
    try {
      process.kill(id, 0);
      return true;
    } catch {
      return false;
    }
  };
  try {
    const deadline = Date.now() + 10000;
    while (!pid) {
      assert.ok(Date.now() < deadline);
      await new Promise((r) => setTimeout(r, 10));
    }
    parent.kill("SIGINT");
    const [code] = await exited;
    assert.notEqual(code, 0);
    assert.equal(alive(pid), false);
  } finally {
    if (parent.exitCode === null && parent.signalCode === null) parent.kill("SIGKILL");
    if (pid && alive(pid)) process.kill(pid, "SIGKILL");
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { stopAcceptanceChild } from "./helpers/customer-acceptance-server.ts";

test("acceptance cleanup returns for a child already terminated by signal", async () => {
  const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" });
  await once(child, "spawn");
  const exited = once(child, "exit");
  child.kill("SIGKILL");
  await exited;
  assert.equal(child.exitCode, null);
  assert.equal(child.signalCode, "SIGKILL");
  assert.equal(
    await Promise.race([
      stopAcceptanceChild(child).then(() => true),
      new Promise<boolean>((r) => setTimeout(() => r(false), 200)),
    ]),
    true,
    "cleanup must not wait for an exit event that already happened",
  );
});

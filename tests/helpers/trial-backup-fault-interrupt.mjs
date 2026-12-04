import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import path from "node:path";
import { untilFault, stopFaultChild, faultChildExit } from "./trial-backup-fault-resources.mjs";

export async function verifyFaultRunnerInterrupt(root) {
  const runner = spawn(
    process.execPath,
    [path.join(root, "tests/integration/trial-backup-fault.mjs"), "--interrupt-probe"],
    {
      cwd: root,
      env: { PATH: process.env.PATH, PG_BINDIR: process.env.PG_BINDIR },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    },
  );
  const closed = faultChildExit(runner);
  let proof;
  runner.on("message", (message) => {
    if (message.event === "fault-probe") proof = message;
  });
  try {
    await untilFault(() => {
      assert.equal(runner.exitCode, null, "owned probe must reach its checkpoint");
      return Boolean(proof);
    });
    runner.kill("SIGINT");
    const [code, signal] = await closed;
    assert.equal(code, 1);
    assert.equal(signal, null, "catchable signal must pass through finally");
    assert.equal(
      await access(path.join(proof.work, "pgdata/postmaster.pid")).then(
        () => true,
        () => false,
      ),
      false,
    );
    for (const port of [proof.port, proof.internalPort, proof.pgPort])
      await untilFault(async () => {
        try {
          await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(200) });
          return false;
        } catch {
          return true;
        }
      });
    console.log("PASS native runner SIGINT closes owned runtime, HTTP and postmaster");
  } finally {
    await stopFaultChild(runner);
  }
}

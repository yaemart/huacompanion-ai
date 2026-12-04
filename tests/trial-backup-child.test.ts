import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, access, rm } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import os from "node:os";
import path from "node:path";
import { runPrivate } from "../scripts/lib/trial-backup-bundle.mjs";

test("aborted capture waits for its delayed child close before settling", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "hua-child-close-"));
  const ready = path.join(directory, "ready");
  const terminated = path.join(directory, "terminated");
  const controller = new AbortController();
  let settled = false;
  const pending = runPrivate(
    process.execPath,
    [
      "-e",
      "const fs=require('node:fs');process.on('SIGTERM',()=>{" +
        "fs.writeFileSync(process.argv[2],'term');setTimeout(()=>process.exit(0),400)});" +
        "fs.writeFileSync(process.argv[1],'ready');setInterval(()=>{},1000)",
      ready,
      terminated,
    ],
    { env: { PATH: process.env.PATH }, signal: controller.signal },
  ).finally(() => {
    settled = true;
  });
  const rejected = assert.rejects(pending, /^Error: Backup subprocess failed$/);
  async function waitFor(file: string) {
    const end = Date.now() + 5000;
    for (;;) {
      if (
        await access(file).then(
          () => true,
          () => false,
        )
      )
        return;
      assert.ok(Date.now() < end, "owned child checkpoint timeout");
      await setTimeout(10);
    }
  }
  try {
    await waitFor(ready);
    controller.abort();
    await waitFor(terminated);
    assert.equal(settled, false, "abort error must not precede physical child close");
    await rejected;
  } finally {
    controller.abort();
    await rejected;
    await rm(directory, { recursive: true, force: true });
  }
});

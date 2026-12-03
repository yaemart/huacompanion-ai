import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("cancellation checkpoint is not visible while its writer has only opened the file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hua-owned-checkpoint-"));
  const path = join(dir, "checkpoint.json"),
    release = join(dir, "release");
  const helper = new URL("./helpers/trial-checkpoint.ts", import.meta.url).href;
  const source = `import fs from 'node:fs';import {syncBuiltinESMExports} from 'node:module';
    import {publishTrialCheckpoint} from ${JSON.stringify(helper)};
    const native=fs.writeFileSync;
    fs.writeFileSync=(file,data,options)=>{
      fs.closeSync(fs.openSync(file,options?.flag??'w',0o600));console.log('opened');
      const end=Date.now()+5000;
      while(!fs.existsSync(${JSON.stringify(release)})){
        if(Date.now()>end)throw Error('owned checkpoint fixture deadline');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5);
      }
      native(file,data,{...options,flag:'w'});
    };syncBuiltinESMExports();
    publishTrialCheckpoint(${JSON.stringify(path)},{nonce:'fictional',pid:123});`;
  const child = spawn(
    process.execPath,
    ["--experimental-strip-types", "--input-type=module", "-e", source],
    {
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const exited = once(child, "exit");
  let opened = false;
  child.stdout.on("data", () => (opened = true));
  try {
    const end = Date.now() + 5000;
    while (!opened) {
      assert.ok(Date.now() < end, "writer reaches the real opened-but-not-written boundary");
      await new Promise((r) => setTimeout(r, 10));
    }
    const premature = existsSync(path);
    writeFileSync(release, "go");
    assert.equal((await exited)[0], 0);
    assert.equal(premature, false, "the reader cannot observe an empty checkpoint");
    assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { nonce: "fictional", pid: 123 });
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await exited;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import fs from "node:fs";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { operate } from "../../scripts/lib/offline-backup-fs-actor.mjs";
import { commitMarker } from "../../scripts/lib/offline-backup-files.mjs";

const [mode, root] = process.argv.slice(2);
if (mode === "race-read" || mode === "race-write") {
  const inside = path.join(root, "inside");
  const outside = path.join(root, "outside");
  fs.mkdirSync(inside, { mode: 0o700 });
  fs.mkdirSync(outside, { mode: 0o700 });
  fs.writeFileSync(path.join(inside, "data"), "approved", { mode: 0o600 });
  fs.writeFileSync(path.join(outside, "data"), "outside", { mode: 0o600 });
  const original = fs.openSync;
  let replaced = false;
  fs.openSync = (...args) => {
    if (!replaced && (args[0] === "data" || args[0] === "new-file")) {
      replaced = true;
      fs.renameSync(inside, inside + "-old");
      fs.symlinkSync(outside, inside);
    }
    return original(...args);
  };
  try {
    assert.throws(() =>
      operate(
        {
          op: mode === "race-read" ? "read" : "write",
          value: path.join(inside, mode === "race-read" ? "data" : "new-file"),
          boundary: inside,
          limit: 100,
        },
        Buffer.from("private payload"),
      ),
    );
    assert.equal(replaced, true);
    assert.equal(fs.readFileSync(path.join(outside, "data"), "utf8"), "outside");
    assert.equal(fs.existsSync(path.join(outside, "new-file")), false);
  } finally {
    fs.openSync = original;
  }
} else {
  const original = childProcess.spawnSync;
  let failed = false;
  const marker = mode.startsWith("success") ? "SUCCESS" : "COMPLETE";
  childProcess.spawnSync = (...args) => {
    const request = JSON.parse(args[1][1]);
    const injectSync = request.op === "sync" && fs.existsSync(path.join(root, marker)) && !failed;
    const injectClose =
      mode.endsWith("close") &&
      request.op === "write" &&
      request.value === path.join(root, marker + ".tmp");
    if (injectSync || injectClose) {
      failed = true;
      const method = injectClose ? "closeSync" : "fsyncSync";
      const code = `import fs from 'node:fs';const original=fs.${method};fs.${method}=(...args)=>{original(...args);const error=Error('synthetic I/O failure');error.code='EIO';throw error;};`;
      return original(
        args[0],
        ["--import", "data:text/javascript," + encodeURIComponent(code), ...args[1]],
        args[2],
      );
    }
    // Even if unlink also fails, INVALID must make the seal unacceptable.
    if (request.op === "remove" && mode === "seal-invalid")
      return { status: 1, stdout: Buffer.alloc(0), stderr: Buffer.from('{"code":"EACCES"}') };
    return original(...args);
  };
  syncBuiltinESMExports();
  try {
    await assert.rejects(commitMarker(root, marker, Buffer.from("synthetic seal")));
    assert.equal(failed, true);
    assert.ok(!fs.existsSync(path.join(root, marker)) || fs.existsSync(path.join(root, "INVALID")));
  } finally {
    childProcess.spawnSync = original;
    syncBuiltinESMExports();
  }
}

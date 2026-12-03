import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stopEntryBrowser } from "./helpers/entry-browser-cleanup.ts";

test("owned browser cleanup stops a profile-writing descendant after the leader exits", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hua-owned-browser-cleanup-"));
  const leaf = `const fs=require('node:fs');process.on('SIGTERM',()=>{});
    setInterval(()=>{fs.mkdirSync(process.argv[1],{recursive:true});
    fs.writeFileSync(process.argv[1]+'/late','owned');},20);setTimeout(()=>process.exit(0),15000);`;
  const source = `const {spawn}=require('node:child_process');
    const p=spawn(process.execPath,['-e',${JSON.stringify(leaf)},${JSON.stringify(dir)}],{stdio:'ignore'});
    console.log(p.pid);process.on('SIGTERM',()=>process.exit(0));setTimeout(()=>process.exit(0),15000);`;
  const child = spawn(process.execPath, ["-e", source], {
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "ignore"],
  });
  let leafPID = 0;
  child.stdout.on("data", (data) => (leafPID = Number(String(data).trim())));
  try {
    const deadline = Date.now() + 10000;
    while (!existsSync(join(dir, "late"))) {
      assert.ok(Date.now() < deadline, "owned descendant starts writing");
      await new Promise((r) => setTimeout(r, 10));
    }
    await stopEntryBrowser(child, dir);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(existsSync(dir), false, "no late descendant recreates the profile");
  } finally {
    try {
      if (process.platform !== "win32") process.kill(-child.pid!, "SIGKILL");
      else if (leafPID) process.kill(leafPID, "SIGKILL");
    } catch {
      /* owned fixture already stopped */
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { spawn } from "node:child_process";
import { mkdtemp, access, writeFile, readFile, rm, rename, mkdir, symlink } from "node:fs/promises";
import { setImmediate, setTimeout } from "node:timers/promises";
import path from "node:path";
import os from "node:os";
import { ownedBrowserProfile } from "./helpers/browser-profile.ts";

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );
async function until(check: () => Promise<boolean>) {
  const end = Date.now() + 5000;
  while (!(await check())) {
    assert.ok(Date.now() < end, "owned browser fixture checkpoint expired");
    await setTimeout(10);
  }
}
function controlledChild() {
  const killed = Promise.withResolvers<void>();
  const signals: string[] = [];
  const child = Object.assign(new EventEmitter(), {
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
    kill(signal: NodeJS.Signals) {
      signals.push(signal);
      if (signal === "SIGKILL") {
        child.signalCode = signal;
        child.emit("exit", null, signal);
        killed.resolve();
      }
      return true;
    },
  });
  return { child, signals, killed };
}

test("profile survives error and KILL exit until the owned child physically closes", async () => {
  const profile = ownedBrowserProfile();
  const f = controlledChild();
  const close = profile.track(f.child, { graceMs: 5 });
  const pending = close();
  try {
    assert.strictEqual(close(), pending);
    f.child.emit("error", Error("controlled child error before close"));
    await f.killed.promise;
    await setImmediate();
    assert.equal(await exists(profile.directory), true, "exit/KILL is not close");
    f.child.emit("close", null, "SIGKILL");
    await pending;
    assert.equal(await exists(profile.directory), false);
    assert.deepEqual(f.signals, ["SIGTERM", "SIGKILL"]);
    assert.strictEqual(close(), pending);
  } finally {
    f.child.emit("close", null, "SIGKILL");
    await pending.catch(() => {});
    await rm(profile.directory, { recursive: true, force: true });
  }
});

for (const mode of ["cooperate", "ignore"])
  test("real owned child " + mode + " is gone before profile deletion", async () => {
    const profile = ownedBrowserProfile();
    const controls = await mkdtemp(path.join(os.tmpdir(), "hua-browser-controls-"));
    const child = spawn(
      process.execPath,
      [
        "-e",
        "const f=require('node:fs'),p=require('node:path'),d=process.argv[1];" +
          "process.on('SIGTERM',()=>{f.writeFileSync(p.join(d,'term'),'term')});" +
          "f.writeFileSync(p.join(d,'ready'),'ready');setInterval(()=>{" +
          "if(process.argv[2]==='cooperate'&&f.existsSync(p.join(d,'release')))process.exit(0)},10)",
        controls,
        mode,
      ],
      { env: { PATH: process.env.PATH, NODE_ENV: "test" }, stdio: "ignore" },
    );
    const exited = once(child, "exit");
    const close = profile.track(child, { graceMs: mode === "ignore" ? 10 : 3000 });
    try {
      await until(() => exists(path.join(controls, "ready")));
      const pending = close();
      if (mode === "cooperate") {
        await until(() => exists(path.join(controls, "term")));
        assert.equal(await exists(profile.directory), true);
        await writeFile(path.join(controls, "release"), "release");
      }
      await pending;
      assert.equal(await exists(profile.directory), false);
      assert.equal(
        mode === "ignore" ? child.signalCode : child.exitCode,
        mode === "ignore" ? "SIGKILL" : 0,
      );
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await exited;
      await close();
      await rm(controls, { recursive: true, force: true });
    }
  });

for (const change of ["directory", "symlink"])
  test("a substituted profile " + change + " cannot delete unrelated files", async () => {
    const profile = ownedBrowserProfile();
    const f = controlledChild();
    const close = profile.track(f.child);
    const other = await mkdtemp(path.join(os.tmpdir(), "hua-browser-other-"));
    const moved = profile.directory + "-original";
    await writeFile(path.join(other, "untouched"), "keep");
    try {
      await rename(profile.directory, moved);
      if (change === "directory") await mkdir(profile.directory);
      else await symlink(other, profile.directory);
      f.child.exitCode = 0;
      f.child.emit("close", 0, null);
      await assert.rejects(close(), /Browser profile identity changed/);
      assert.equal(await readFile(path.join(other, "untouched"), "utf8"), "keep");
      assert.equal(await exists(moved), true);
    } finally {
      await rm(profile.directory, { recursive: true, force: true });
      await rm(moved, { recursive: true, force: true });
      await rm(other, { recursive: true, force: true });
    }
  });

test("spawn failure closes before cleanup and does not become an unhandled error", async () => {
  const profile = ownedBrowserProfile();
  const child = spawn(process.execPath + "-missing", [], {
    env: { PATH: process.env.PATH, NODE_ENV: "test" },
    stdio: "ignore",
  });
  let failed = false;
  child.on("error", () => {
    failed = true;
  });
  const close = profile.track(child);
  await close();
  assert.equal(failed, true);
  assert.equal(await exists(profile.directory), false);
});

test("a cleanup failure preserves an existing browser assertion as well", async () => {
  const profile = ownedBrowserProfile();
  const f = controlledChild();
  const close = profile.track(f.child);
  const original = Error("original scope assertion");
  const moved = profile.directory + "-original";
  try {
    await rename(profile.directory, moved);
    await mkdir(profile.directory);
    f.child.exitCode = 0;
    f.child.emit("close", 0, null);
    await assert.rejects(close(original), (error: unknown) => {
      assert.ok(error instanceof AggregateError);
      assert.strictEqual(error.errors[0], original);
      assert.match(String(error.errors[1]), /Browser profile identity changed/);
      return true;
    });
  } finally {
    await rm(profile.directory, { recursive: true, force: true });
    await rm(moved, { recursive: true, force: true });
  }
});

test("bad grace or reattachment cannot signal and missing profile cleanup is idempotent", async () => {
  const profile = ownedBrowserProfile();
  const f = controlledChild();
  for (const graceMs of [0, -1, NaN, 3001])
    assert.throws(() => profile.track(f.child, { graceMs }));
  assert.deepEqual(f.signals, []);
  const close = profile.track(f.child);
  assert.throws(() => profile.track(f.child));
  await rm(profile.directory, { recursive: true });
  f.child.exitCode = 0;
  f.child.emit("close", 0, null);
  await close();
  assert.deepEqual(f.signals, []);
});

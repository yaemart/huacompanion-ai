import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { backupShutdown } from "../scripts/lib/trial-backup-shutdown.mjs";

function fixture() {
  const events: string[] = [];
  const names = [
    "quiesce",
    "abort",
    "waitRun",
    "stopNext",
    "closeGateway",
    "closeStore",
    "removeSignals",
  ];
  const actions = Object.fromEntries(
    names.map((name) => [
      name,
      () => {
        events.push(name);
      },
    ]),
  );
  return { events, names, actions };
}
test("concurrent stop joins the same pending shutdown and never closes resources before the run", async () => {
  const f = fixture();
  const gate = Promise.withResolvers<void>();
  f.actions.waitRun = () => {
    f.events.push("waitRun");
    return gate.promise;
  };
  const shutdown = backupShutdown(f.actions);
  assert.equal((await shutdown.observe(5)).phase, "idle");
  assert.deepEqual(f.events, []);
  const first = shutdown.stop();
  assert.deepEqual(f.events, ["quiesce"]);
  assert.strictEqual(shutdown.stop(), first);
  await setImmediate();
  assert.deepEqual(f.events, ["quiesce", "abort", "waitRun"]);
  const observed = await shutdown.observe(5);
  assert.equal(observed.phase, "stopping");
  assert.equal(observed.stage, "waitRun");
  assert.equal(observed.timedOut, true);
  assert.deepEqual(f.events, ["quiesce", "abort", "waitRun"]);
  gate.resolve();
  assert.equal((await first).phase, "closed");
  assert.deepEqual(f.events, f.names);
  assert.strictEqual(shutdown.stop(), first);
  assert.equal((await shutdown.observe(5)).timedOut, false);
});
test("a failed close keeps the terminal result failed while all safe cleanup steps run once", async () => {
  const f = fixture();
  for (const name of ["stopNext", "closeStore"])
    f.actions[name] = () => {
      f.events.push(name);
      throw Error("private provider body");
    };
  const shutdown = backupShutdown(f.actions);
  const first = shutdown.stop();
  await assert.rejects(first, /^Error: Backup shutdown incomplete$/);
  assert.deepEqual(f.events, f.names);
  assert.equal(shutdown.snapshot().phase, "failed");
  assert.deepEqual(shutdown.snapshot().failedStages, ["stopNext", "closeStore"]);
  assert.equal(JSON.stringify(shutdown.snapshot()).includes("private"), false);
  assert.strictEqual(shutdown.stop(), first);
  await assert.rejects(shutdown.stop());
  assert.equal((await shutdown.observe(5)).phase, "failed");
});
test("a rejected run cannot be swallowed into a closed result", async () => {
  const f = fixture();
  f.actions.waitRun = () => {
    f.events.push("waitRun");
    throw Error("private DB failure");
  };
  const shutdown = backupShutdown(f.actions);
  await assert.rejects(shutdown.stop());
  assert.deepEqual(f.events, f.names);
  assert.deepEqual(shutdown.snapshot().failedStages, ["waitRun"]);
});
test("invalid observers and missing callbacks have no resource side effects", async () => {
  const f = fixture();
  const shutdown = backupShutdown(f.actions);
  for (const timeout of [0, -1, NaN, 60001, 1.5]) await assert.rejects(shutdown.observe(timeout));
  assert.deepEqual(f.events, []);
  assert.throws(() => backupShutdown({ ...f.actions, closeStore: null }));
  assert.deepEqual(f.events, []);
});
test("published snapshots cannot mutate future status or failed-stage records", async () => {
  const f = fixture();
  const shutdown = backupShutdown(f.actions);
  const initial = shutdown.snapshot();
  assert.ok(Object.isFrozen(initial));
  assert.throws(() => (initial.failedStages as string[]).push("arbitrary"));
  await shutdown.stop();
  assert.equal(initial.phase, "idle");
  assert.equal(shutdown.snapshot().phase, "closed");
  assert.deepEqual(shutdown.snapshot().failedStages, []);
});

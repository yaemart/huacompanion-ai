import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  assertFaultPostmaster,
  faultInterruption,
} from "./helpers/trial-backup-fault-resources.mjs";

test("fault cleanup refuses a substituted PID or restarted postmaster before any signal", () => {
  const identity = { pid: 123, epoch: "1700000000", started: "2023-11-14T22:13:20.000Z" };
  const current = { ...identity };
  assert.doesNotThrow(() => assertFaultPostmaster(identity, current));
  for (const change of [{ pid: 456 }, { epoch: "1700000001" }, { started: "changed" }])
    assert.throws(() => assertFaultPostmaster(identity, { ...current, ...change }));
});

test("runner interruption cancels its waits and removes only its own signal handlers", () => {
  const host = new EventEmitter();
  const other = () => {};
  host.on("SIGTERM", other);
  const control = faultInterruption(host);
  host.emit("SIGINT");
  assert.equal(control.signal.aborted, true);
  host.emit("SIGTERM");
  control.close();
  assert.equal(host.listenerCount("SIGINT"), 0);
  assert.deepEqual(host.listeners("SIGTERM"), [other]);
});

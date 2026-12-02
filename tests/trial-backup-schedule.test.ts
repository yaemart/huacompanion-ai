import test from "node:test";
import assert from "node:assert/strict";
import { backupTick } from "../scripts/lib/trial-backup-schedule.mjs";
import { runBackupCycle } from "../scripts/lib/trial-backup-cycle.mjs";
test("scheduler records attempt before execution, excludes reentry and does not retry failed slot forever", async () => {
  let value: Record<string, unknown> = {};
  const state = {
    read: async () => value,
    write: async (v: Record<string, unknown>) => {
      value = v;
    },
  };
  let calls = 0;
  const tick = backupTick({
    state,
    run: async () => {
      calls++;
      throw Error("secret");
    },
    clock: () => new Date("2026-12-02T20:00:00Z"),
  });
  await Promise.all([tick(), tick()]);
  await tick();
  assert.equal(calls, 1);
  assert.equal(value.lastAttemptSlot, "2026-12-02");
  assert.equal(value.phase, "failed");
});
test("resume failure suppresses publication but cleanup still executes", async () => {
  const events: string[] = [];
  await assert.rejects(
    runBackupCycle({
      freeze: async () => {},
      capture: async () => ({}),
      resume: async () => {
        throw Error("resume failed");
      },
      publish: async () => {
        events.push("published");
      },
      cleanup: async () => {
        events.push("cleaned");
      },
    }),
    /Backup cycle failed/,
  );
  assert.deepEqual(events, ["cleaned"]);
});

test("an interrupted slot gets one bounded recovery even after repeated restart", async () => {
  let value: Record<string, unknown> = {
    lastAttemptSlot: "2026-12-02",
    inProgress: true,
    attempts: 1,
  };
  let calls = 0;
  const state = {
    read: async () => value,
    write: async (v: Record<string, unknown>) => {
      value = v;
    },
  };
  const options = {
    state,
    run: async () => {
      calls++;
      return { completedAt: "ok" };
    },
    clock: () => new Date("2026-12-02T20:00:00Z"),
  };
  await backupTick(options)();
  assert.equal(calls, 1);
  assert.equal(value.attempts, 2);
  assert.equal(value.inProgress, false);
  value = { ...value, inProgress: true };
  await backupTick(options)();
  assert.equal(calls, 1);
});
test("a failed resume invokes fatal recovery but a failed capture does not", async () => {
  for (const phase of ["capture", "resume"]) {
    let value: Record<string, unknown> = {};
    let fatal = 0;
    const state = {
      read: async () => value,
      write: async (v: Record<string, unknown>) => {
        value = v;
      },
    };
    await backupTick({
      state,
      run: async () => {
        throw Error("Backup cycle failed: " + phase);
      },
      onFatal: () => {
        fatal++;
      },
      clock: () => new Date("2026-12-02T20:00:00Z"),
    })();
    assert.equal(fatal, phase === "resume" ? 1 : 0);
    assert.equal(value.inProgress, false);
  }
});

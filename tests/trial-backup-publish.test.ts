import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { publishBundle, runBackupCycle } from "../scripts/lib/trial-backup-cycle.mjs";
import { checkLatestBackup } from "../scripts/lib/trial-backup-check.mjs";
const sourceSHA = "a".repeat(40);
const now = new Date("2026-12-02T20:00:00Z");
async function fixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "hua-publish-test-"));
  for (const n of ["database.dump", "media.tar.gz", "inventory.json"])
    await writeFile(path.join(directory, n), "synthetic-" + n, { mode: 0o600 });
  const objects = new Map<string, Buffer>();
  const puts: string[] = [];
  const store = {
    putIfAbsent: async (k: string, b: Buffer) => {
      assert.ok(!objects.has(k));
      puts.push(k);
      objects.set(k, Buffer.from(b));
    },
    putIndex: async (b: Buffer) => {
      objects.set("latest.json", Buffer.from(b));
    },
    get: async (k: string) => {
      if (!objects.has(k)) throw Error("missing");
      return objects.get(k)!;
    },
    head: async (k: string) => ({ bytes: (await store.get(k)).length }),
  };
  return {
    directory,
    objects,
    puts,
    store,
    cleanup: () => rm(directory, { recursive: true, force: true }),
  };
}
test("complete marker is last immutable object and checker accepts verified publication", async () => {
  const f = await fixture();
  try {
    await publishBundle(f, f.store, { sourceSHA, startedAt: now, capturedAt: now, now: () => now });
    assert.ok(f.puts.at(-1)?.endsWith("/complete.json"));
    assert.equal((await checkLatestBackup(f.store, { now })).ok, true);
  } finally {
    await f.cleanup();
  }
});
test("partial upload and corrupt readback never create success marker or latest index", async () => {
  for (const corrupt of [false, true]) {
    const f = await fixture();
    try {
      const store = {
        ...f.store,
        putIfAbsent: async (k: string, b: Buffer) => {
          if (!corrupt && k.endsWith("media.tar.gz")) throw Error("secret-service-error");
          await f.store.putIfAbsent(k, b);
        },
        get: async (k: string) => (corrupt ? Buffer.from("corrupt") : f.store.get(k)),
      };
      await assert.rejects(
        publishBundle(f, store, { sourceSHA, startedAt: now, capturedAt: now, now: () => now }),
      );
      assert.equal(
        [...f.objects.keys()].some((k) => k.endsWith("complete.json") || k === "latest.json"),
        false,
      );
    } finally {
      await f.cleanup();
    }
  }
});
test("site resumes before slow upload and also when capture fails", async () => {
  for (const fails of [false, true]) {
    const events: string[] = [];
    const deps = {
      freeze: async () => {
        events.push("freeze");
      },
      capture: async () => {
        events.push("capture");
        if (fails) throw Error("capture secret");
        return {};
      },
      resume: async () => {
        events.push("resume");
      },
      publish: async () => {
        events.push("publish");
      },
      cleanup: async () => {
        events.push("cleanup");
      },
    };
    if (fails) await assert.rejects(runBackupCycle(deps), /Backup cycle failed/);
    else await runBackupCycle(deps);
    assert.deepEqual(
      events,
      fails
        ? ["freeze", "capture", "resume", "cleanup"]
        : ["freeze", "capture", "resume", "publish", "cleanup"],
    );
  }
});
test("checker rejects missing, stale, future and incomplete publication without leaking source errors", async () => {
  const f = await fixture();
  try {
    await assert.rejects(checkLatestBackup(f.store, { now }), /Backup check failed/);
    await publishBundle(f, f.store, { sourceSHA, startedAt: now, capturedAt: now, now: () => now });
    await assert.rejects(
      checkLatestBackup(f.store, { now: new Date(now.getTime() + 27 * 3600000) }),
    );
    await assert.rejects(checkLatestBackup(f.store, { now: new Date(now.getTime() - 600000) }));
    const key = f.puts.find((k) => k.endsWith("media.tar.gz"))!;
    f.objects.delete(key);
    await assert.rejects(checkLatestBackup(f.store, { now }), /Backup check failed/);
  } finally {
    await f.cleanup();
  }
});

test("bundle cleanup failure rejects the cycle with a fixed safe error", async () => {
  await assert.rejects(
    runBackupCycle({
      freeze: async () => {},
      capture: async () => ({}),
      resume: async () => {},
      publish: async () => ({}),
      cleanup: async () => {
        throw Error("secret filesystem path");
      },
    }),
    /^Error: Backup cycle cleanup failed$/,
  );
});

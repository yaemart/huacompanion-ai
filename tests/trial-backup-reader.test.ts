import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { verifyBackupRead } from "../scripts/lib/trial-backup-verify.mjs";

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const batch = "auto/20261204T000300000Z-" + "b".repeat(32);
const now = new Date("2026-12-04T00:04:00.000Z");
const record = {
  operationID: "B-20261204-test",
  mode: "verify",
  sourceSHA: "a".repeat(40),
  b0: "2026-12-04T00:00:00.000Z",
  previousBatch: null,
  lastSuccess: "2026-12-04T00:03:00.000Z",
};
function fixture() {
  const payloads = {
    "database.dump": Buffer.from("fictional database"),
    "media.tar.gz": Buffer.from("fictional media"),
    "inventory.json": Buffer.from("fictional inventory"),
  };
  const manifest = {
    version: 1,
    batch,
    sourceSHA: record.sourceSHA,
    startedAt: "2026-12-04T00:01:00.000Z",
    capturedAt: "2026-12-04T00:02:00.000Z",
    completedAt: record.lastSuccess,
    files: Object.fromEntries(
      Object.entries(payloads).map(([name, bytes]) => [
        name,
        { bytes: bytes.length, sha256: digest(bytes) },
      ]),
    ),
  };
  const objects = new Map(
    Object.entries(payloads).map(([name, bytes]) => [batch + "/" + name, bytes]),
  );
  function publish() {
    const bytes = Buffer.from(JSON.stringify(manifest));
    objects.set(batch + "/complete.json", bytes);
    objects.set(
      "latest.json",
      Buffer.from(JSON.stringify({ version: 1, batch, sha256: digest(bytes) })),
    );
  }
  publish();
  const reads: Array<{ key: string; limit: number }> = [];
  const store = {
    async get(key: string, signal?: AbortSignal, limit = 67108864) {
      signal?.throwIfAborted();
      reads.push({ key, limit });
      if (!objects.has(key)) throw Error("sensitive provider details");
      const bytes = objects.get(key)!;
      if (bytes.length > limit) throw Error("over limit");
      return Buffer.from(bytes);
    },
    async head(key: string) {
      return { bytes: objects.get(key)?.length };
    },
  };
  return { objects, manifest, publish, store, reads, payloads };
}

test("full reader verifies all three actual bodies and only returns hashes and binding metadata", async () => {
  const f = fixture();
  const result = await verifyBackupRead(f.store, record, { now });
  assert.equal(result.ok, true);
  assert.ok("files" in result);
  assert.equal(result.batch, batch);
  assert.equal(result.sourceSHA, record.sourceSHA);
  assert.equal(result.completedAt, record.lastSuccess);
  assert.deepEqual(result.files, f.manifest.files);
  assert.equal(JSON.stringify(result).includes("fictional database"), false);
  assert.equal(f.reads.filter((r) => r.key === "latest.json").length, 2);
  assert.equal(f.reads.filter((r) => r.key === batch + "/complete.json").length, 2);
  for (const r of f.reads)
    assert.equal(
      r.limit,
      r.key === "latest.json" || r.key.endsWith("/complete.json") ? 16384 : 67108864,
    );
});

test("same-length corrupted body is rejected even with a valid HEAD", async () => {
  const f = fixture();
  f.objects.set(batch + "/database.dump", Buffer.alloc(f.payloads["database.dump"].length, 120));
  await assert.rejects(
    verifyBackupRead(f.store, record, { now }),
    /^Error: Backup verification failed$/,
  );
});

test("reader binds the exact source and original batch and operation times", async () => {
  const patches = [
    { sourceSHA: "c".repeat(40) },
    { previousBatch: batch },
    { b0: "2026-12-04T00:01:00.001Z" },
    { lastSuccess: "2026-12-04T00:03:00.001Z" },
    { b0: "2026-12-04T00:00:00Z" },
  ];
  for (const patch of patches) {
    const f = fixture();
    await assert.rejects(verifyBackupRead(f.store, { ...record, ...patch }, { now }));
  }
});

test("invalid manifest schemas or unordered and invalid UTC times never pass", async () => {
  const patches = [
    { batch: "auto/../secret" },
    { sourceSHA: "invalid" },
    { startedAt: "2026-12-04T00:02:00.001Z" },
    { capturedAt: "2026-12-04T00:03:00.001Z" },
    { startedAt: "invalid" },
    { completedAt: "2026-12-04T00:03:00Z" },
    { version: 2 },
  ];
  for (const patch of patches) {
    const f = fixture();
    Object.assign(f.manifest, patch);
    f.publish();
    await assert.rejects(verifyBackupRead(f.store, record, { now }));
  }
});

test("manifest requires exactly three payloads with bounded positive sizes and SHA256", async () => {
  for (const patch of [
    { bytes: 0 },
    { bytes: 67108865 },
    { bytes: 1.5 },
    { sha256: "bad" },
    { bytes: 1 },
  ]) {
    const f = fixture();
    Object.assign(f.manifest.files["database.dump"], patch);
    f.publish();
    await assert.rejects(verifyBackupRead(f.store, record, { now }));
  }
  for (const extra of [true, false]) {
    const f = fixture();
    if (extra) Object.assign(f.manifest.files, { "secret.txt": f.manifest.files["database.dump"] });
    else delete f.manifest.files["database.dump"];
    f.publish();
    await assert.rejects(verifyBackupRead(f.store, record, { now }));
  }
});

test("HEAD mismatch, missing body and provider error never leak provider text", async () => {
  for (const missing of [true, false]) {
    const f = fixture();
    if (missing) f.objects.delete(batch + "/media.tar.gz");
    else f.store.head = async () => ({ bytes: -1 });
    await assert.rejects(
      verifyBackupRead(f.store, record, { now }),
      /^Error: Backup verification failed$/,
    );
  }
});

test("a changed ending pointer or complete marker never switches to a new batch", async () => {
  for (const latest of [true, false]) {
    const f = fixture();
    const get = f.store.get;
    let count = 0;
    f.store.get = async (key, signal, limit) => {
      const target = latest ? "latest.json" : batch + "/complete.json";
      if (key === target && ++count === 2) return Buffer.from("changed target");
      return get(key, signal, limit);
    };
    await assert.rejects(verifyBackupRead(f.store, record, { now }));
    assert.equal(
      f.reads.some((r) => r.key.includes("changed target")),
      false,
    );
  }
});

test("drift retains the originally selected batch and hashes in a failed evidence record", async () => {
  for (const latest of [true, false]) {
    const f = fixture();
    const indexSHA = digest(f.objects.get("latest.json")!);
    const completeSHA = digest(f.objects.get(batch + "/complete.json")!);
    const get = f.store.get;
    let count = 0;
    f.store.get = async (key, signal, limit) => {
      if (key === (latest ? "latest.json" : batch + "/complete.json") && ++count === 2)
        return Buffer.from("private changed pointer must never be echoed");
      return get(key, signal, limit);
    };
    await assert.rejects(
      verifyBackupRead(f.store, record, { now }),
      (
        error: Error & {
          evidence?: { ok: boolean; batch: string; indexSHA256: string; completeSHA256: string };
        },
      ) => {
        assert.ok(error.evidence);
        assert.equal(error.evidence.ok, false);
        assert.equal(error.evidence.batch, batch);
        assert.equal(error.evidence.indexSHA256, indexSHA);
        assert.equal(error.evidence.completeSHA256, completeSHA);
        assert.equal(JSON.stringify(error.evidence).includes("private changed"), false);
        return true;
      },
    );
  }
});

test("metadata is bounded and malformed or path-bearing index entries are rejected", async () => {
  for (const value of [
    Buffer.alloc(16385, 32),
    Buffer.from("not JSON"),
    Buffer.from(JSON.stringify({ version: 1, batch: "../private", sha256: "a".repeat(64) })),
  ]) {
    const f = fixture();
    f.objects.set("latest.json", value);
    await assert.rejects(verifyBackupRead(f.store, record, { now }));
    assert.equal(f.reads.length, 1);
  }
  const f = fixture();
  f.objects.set(batch + "/complete.json", Buffer.alloc(16385, 32));
  await assert.rejects(verifyBackupRead(f.store, record, { now }));
});

test("age, future tolerance and cancellation apply before a success result", async () => {
  for (const clock of [
    new Date("2026-12-05T02:01:00.001Z"),
    new Date("2026-12-03T23:57:59.999Z"),
    new Date(NaN),
  ]) {
    const f = fixture();
    await assert.rejects(verifyBackupRead(f.store, record, { now: clock }));
  }
  const f = fixture();
  await assert.rejects(verifyBackupRead(f.store, record, { now, signal: AbortSignal.abort() }));
  assert.equal(f.reads.length, 0);
});

test("B0 records only the existing validated pointer and never downloads payloads", async () => {
  const f = fixture();
  const result = await verifyBackupRead(f.store, { ...record, mode: "baseline" }, { now });
  assert.ok("present" in result && result.present);
  assert.ok("batch" in result);
  assert.equal(result.batch, batch);
  assert.deepEqual(
    f.reads.map((r) => r.key),
    ["latest.json"],
  );
  assert.equal("files" in result, false);
});

test("B0 rejects a non-string batch instead of accepting its string coercion", async () => {
  const f = fixture();
  f.objects.set(
    "latest.json",
    Buffer.from(JSON.stringify({ version: 1, batch: [batch], sha256: "a".repeat(64) })),
  );
  await assert.rejects(verifyBackupRead(f.store, { ...record, mode: "baseline" }, { now }));
});

test("B0 absence requires both NoSuchKey and HTTP404 and never hides authorization errors", async () => {
  const read = (name: string, status?: number) => ({
    async get() {
      throw Object.assign(Error("private-provider-body"), {
        name,
        $metadata: { httpStatusCode: status },
      });
    },
  });
  const result = await verifyBackupRead(
    read("NoSuchKey", 404),
    { ...record, mode: "baseline" },
    { now },
  );
  assert.ok("present" in result);
  assert.equal(result.present, false);
  for (const [name, status] of [
    ["NoSuchKey", 403],
    ["NoSuchBucket", 404],
    ["NotFound", 404],
    ["TimeoutError", undefined],
  ] as const)
    await assert.rejects(
      verifyBackupRead(read(name, status), { ...record, mode: "baseline" }, { now }),
      /^Error: Backup verification failed$/,
    );
});

test("exact freshness boundaries remain valid while corrupt complete bytes fail", async () => {
  for (const clock of [
    new Date("2026-12-05T02:01:00.000Z"),
    new Date("2026-12-03T23:58:00.000Z"),
  ]) {
    const f = fixture();
    assert.equal((await verifyBackupRead(f.store, record, { now: clock })).ok, true);
  }
  const f = fixture();
  f.objects.set(batch + "/complete.json", Buffer.from("tampered but not reindexed"));
  await assert.rejects(verifyBackupRead(f.store, record, { now }));
});

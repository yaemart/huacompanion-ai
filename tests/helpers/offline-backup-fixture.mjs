import { mkdtemp, mkdir, writeFile, realpath } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { sha256 } from "../../scripts/lib/trial-backup-config.mjs";

export async function offlineFixture(payloads = {}) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "hua-offline-")));
  const root = path.join(parent, "objects");
  const batch = "auto/20261218T120000000Z-" + "a".repeat(32);
  await mkdir(path.join(root, batch), { recursive: true, mode: 0o700 });
  const stamp = new Date(Date.now() - 1000).toISOString();
  const files = {
    "database.dump": Buffer.from("synthetic dump bytes"),
    "media.tar.gz": Buffer.from("synthetic media bytes"),
    "inventory.json": Buffer.from(JSON.stringify({ tables: {}, media: {} })),
    ...payloads,
  };
  const manifest = {
    version: 1,
    batch,
    sourceSHA: "1".repeat(40),
    startedAt: stamp,
    capturedAt: stamp,
    completedAt: stamp,
    files: Object.fromEntries(
      Object.entries(files).map(([name, bytes]) => [
        name,
        { bytes: bytes.length, sha256: sha256(bytes) },
      ]),
    ),
  };
  const complete = Buffer.from(JSON.stringify(manifest));
  await writeFile(path.join(root, batch, "complete.json"), complete, { mode: 0o600 });
  await writeFile(
    path.join(root, "latest.json"),
    JSON.stringify({ version: 1, batch, sha256: sha256(complete) }),
    { mode: 0o600 },
  );
  for (const [name, bytes] of Object.entries(files))
    await writeFile(path.join(root, batch, name), bytes, { mode: 0o600 });
  const record = {
    version: 1,
    kind: "synthetic-v1",
    operationID: "offline-test",
    sourceSHA: manifest.sourceSHA,
    b0: stamp,
    previousBatch: null,
    lastSuccess: stamp,
    batch,
    completeSHA256: sha256(complete),
  };
  const approval = path.join(parent, "approval.json");
  await writeFile(approval, JSON.stringify(record), { mode: 0o600 });
  return { parent, root, batch, approval, record, files };
}

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, realpath, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { unpackMedia } from "../scripts/lib/offline-backup-media.mjs";
import { mediaGzip, mediaTar } from "./helpers/offline-media-fixture.mjs";
import { sha256 } from "../scripts/lib/trial-backup-config.mjs";

test("offline media extracts exact flat files with private modes", async () => {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "hua-tar-")));
  const bytes = Buffer.from("synthetic private image");
  const inventory = { "abc-123.webp": { bytes: bytes.length, sha256: sha256(bytes) } };
  try {
    const directory = await unpackMedia(
      mediaGzip([
        { name: "./", type: "5" },
        { name: "./abc-123.webp", bytes },
      ]),
      parent,
      inventory,
    );
    assert.deepEqual(await readFile(path.join(directory, "abc-123.webp")), bytes);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test("offline tar rejects unsafe members, extensions, duplicates and corrupt framing", async () => {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "hua-tar-")));
  const bytes = Buffer.from("image");
  const item = { name: "a.webp", bytes };
  const inv = { "a.webp": { bytes: bytes.length, sha256: sha256(bytes) } };
  const badTar = mediaTar([item]);
  badTar[100] ^= 1;
  try {
    for (const name of ["../a.webp", "/a.webp", "a/../a.webp", "a/a.webp", ".backup-ops"])
      await assert.rejects(unpackMedia(mediaGzip([{ name, bytes }]), parent, inv));
    for (const type of ["1", "2", "3", "4", "6", "x", "g", "L", "K"])
      await assert.rejects(unpackMedia(mediaGzip([{ ...item, type }]), parent, inv));
    for (const data of [
      mediaGzip([item, item]),
      gzipSync(badTar),
      gzipSync(mediaTar([item]).subarray(0, 700)),
      gzipSync(Buffer.concat([mediaTar([item]), Buffer.from("evil")])),
      mediaGzip([{ ...item, size: 67108865 }]),
      Buffer.from("not gzip"),
    ])
      await assert.rejects(unpackMedia(data, parent, inv));
    await assert.rejects(unpackMedia(mediaGzip([item]), parent, {}));
    await assert.rejects(unpackMedia(mediaGzip([]), parent, inv));
    await assert.rejects(
      unpackMedia(mediaGzip([item]), parent, {
        "a.webp": { bytes: bytes.length, sha256: "0".repeat(64) },
      }),
    );
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test("offline media accepts ordinary GNU headers without accepting extension members", async () => {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "hua-gnu-")));
  const bytes = Buffer.from("synthetic GNU image");
  const inventory = { "a.webp": { bytes: bytes.length, sha256: sha256(bytes) } };
  try {
    const directory = await unpackMedia(
      mediaGzip([{ name: "a.webp", bytes, gnu: true }]),
      parent,
      inventory,
    );
    assert.deepEqual(await readFile(path.join(directory, "a.webp")), bytes);
    await assert.rejects(
      unpackMedia(mediaGzip([{ name: "a.webp", bytes, gnu: true, type: "L" }]), parent, inventory),
    );
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { S3Client } from "@aws-sdk/client-s3";
import { backupStore } from "../scripts/lib/trial-backup-store.mjs";

function transport(chunks: Buffer[], contentLength?: number, onChunk = () => {}) {
  let constructed = false;
  let requests = 0;
  const body = Readable.from(
    (async function* () {
      for (const chunk of chunks) {
        onChunk();
        yield chunk;
      }
    })(),
  );
  const store = backupStore(
    {
      endpoint: "https://unused.invalid",
      bucket: "unused",
      accessKeyId: "fictional",
      secretAccessKey: "fictional",
    },
    true,
    (options) => {
      constructed = true;
      return new S3Client({
        ...options,
        requestHandler: {
          async handle() {
            requests++;
            return {
              response: {
                statusCode: 200,
                headers:
                  contentLength === undefined ? {} : { "content-length": String(contentLength) },
                body,
              },
            };
          },
          destroy() {},
        },
      });
    },
  );
  // Failure here stops before any send if the implementation ignores the isolated transport.
  assert.equal(constructed, true);
  return { store, destroyed: () => body.destroyed, requests: () => requests };
}

test("bounded GET rejects metadata larger than its own limit and destroys the body", async () => {
  const f = transport([Buffer.from("never consumed")], 16385);
  try {
    await assert.rejects(f.store.get("latest.json", undefined, 16384));
    assert.equal(f.destroyed(), true);
  } finally {
    f.store.close();
  }
});

test("bounded GET stops a chunked body that has no ContentLength", async () => {
  const f = transport(
    [Buffer.alloc(10000), Buffer.alloc(10000), Buffer.from("not read")],
    undefined,
  );
  try {
    await assert.rejects(f.store.get("latest.json", undefined, 16384));
    assert.equal(f.destroyed(), true);
  } finally {
    f.store.close();
  }
});

test("invalid GET limits and an already aborted signal make no SDK request", async () => {
  const f = transport([Buffer.from("ok")], 2);
  try {
    for (const limit of [0, -1, 1.5, NaN, 67108865])
      await assert.rejects(f.store.get("latest.json", undefined, limit));
    await assert.rejects(f.store.get("latest.json", AbortSignal.abort()));
    assert.equal(f.requests(), 0);
  } finally {
    f.store.close();
  }
});

test("cancelling an active GET rejects its result and destroys the body", async () => {
  const controller = new AbortController();
  const f = transport([Buffer.from("ok")], 2, () => controller.abort());
  try {
    await assert.rejects(f.store.get("latest.json", controller.signal, 16384));
    assert.equal(f.destroyed(), true);
  } finally {
    f.store.close();
  }
});

test("legacy GET default accepts larger payload while readOnly never exposes writes", async () => {
  const f = transport([Buffer.alloc(16385, 1)], 16385);
  try {
    assert.equal((await f.store.get("payload")).length, 16385);
    assert.equal("putIfAbsent" in f.store, false);
    assert.equal("putIndex" in f.store, false);
  } finally {
    f.store.close();
  }
});

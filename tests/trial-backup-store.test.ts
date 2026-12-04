import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { S3Client } from "@aws-sdk/client-s3";
import { backupStore } from "../scripts/lib/trial-backup-store.mjs";

function transport(
  chunks: Buffer[],
  contentLength?: number,
  onChunk = () => {},
  response: { status?: number; headers?: Record<string, string> } = {},
) {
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
                statusCode: response.status ?? 200,
                headers: {
                  ...(contentLength === undefined
                    ? {}
                    : { "content-length": String(contentLength) }),
                  ...response.headers,
                },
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

test("SDK cannot collect an unbounded chunked error before GET or HEAD limit enforcement", async () => {
  const chunks = [
    Buffer.from("<Error><Code>AccessDenied</Code><Message>"),
    ...Array.from({ length: 32 }, () => Buffer.alloc(1024, 120)),
    Buffer.from("</Message></Error>"),
  ];
  for (const status of [403, 503])
    for (const head of [false, true]) {
      let consumed = 0;
      const f = transport(chunks, undefined, () => consumed++, { status });
      try {
        await assert.rejects(head ? f.store.head("payload") : f.store.get("payload"));
        assert.ok(
          consumed < chunks.length,
          "SDK must stop before consuming the entire oversized error",
        );
        assert.equal(f.destroyed(), true);
      } finally {
        f.store.close();
      }
    }
});

test("cancellation interrupts SDK error collection and destroys its original stream", async () => {
  const controller = new AbortController();
  let consumed = 0;
  const chunks = [
    Buffer.from("<Error><Code>AccessDenied</Code><Message>"),
    ...Array.from({ length: 32 }, () => Buffer.alloc(1024, 120)),
    Buffer.from("</Message></Error>"),
  ];
  const f = transport(
    chunks,
    undefined,
    () => {
      if (++consumed === 2) controller.abort();
    },
    { status: 503 },
  );
  try {
    await assert.rejects(f.store.get("payload", controller.signal));
    assert.ok(consumed < chunks.length);
    assert.equal(f.destroyed(), true);
  } finally {
    f.store.close();
  }
});

test("unsolicited partial responses and inconsistent GET lengths are rejected", async () => {
  for (const response of [
    { status: 206 },
    { headers: { "content-range": "bytes 0-1/100" } },
    { status: 204 },
  ]) {
    const f = transport([Buffer.from("{}")], 2, () => {}, response);
    try {
      await assert.rejects(f.store.get("latest.json", undefined, 16384));
      assert.equal(f.destroyed(), true);
    } finally {
      f.store.close();
    }
  }
  for (const declared of [1, 100]) {
    const f = transport([Buffer.from("{}")], declared);
    try {
      await assert.rejects(f.store.get("latest.json", undefined, 16384));
    } finally {
      f.store.close();
    }
  }
});

test("small genuine missing-key XML remains distinguishable from denied and partial errors", async () => {
  const xml = Buffer.from("<Error><Code>NoSuchKey</Code><Message>Missing</Message></Error>");
  const f = transport([xml], xml.length, () => {}, { status: 404 });
  try {
    await assert.rejects(
      f.store.get("latest.json", undefined, 16384),
      (error: Error & { $metadata?: { httpStatusCode?: number } }) =>
        error.name === "NoSuchKey" && error.$metadata?.httpStatusCode === 404,
    );
  } finally {
    f.store.close();
  }
});

test("HEAD object size is metadata rather than a response body size", async () => {
  const f = transport([], 67108864);
  try {
    assert.equal((await f.store.head("payload")).bytes, 67108864);
  } finally {
    f.store.close();
  }
});

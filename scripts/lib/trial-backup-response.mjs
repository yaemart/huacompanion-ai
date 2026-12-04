import { Readable, Transform } from "node:stream";

// Runs inside deserialize middleware, before Smithy can collect an error body.
export function boundBackupResponse(response, maxBytes, signal, head) {
  const source = response.body;
  try {
    signal?.throwIfAborted();
    const status = response.statusCode;
    const headers = Object.entries(response.headers || {});
    if (
      !Number.isInteger(status) ||
      status < 200 ||
      status > 599 ||
      (status < 300 && status !== 200) ||
      headers.some(([name]) => name.toLowerCase() === "content-range")
    )
      throw Error();
    const lengths = headers.filter(([name]) => name.toLowerCase() === "content-length");
    let expected;
    if (lengths.length) {
      const value = lengths[0][1];
      if (
        lengths.length !== 1 ||
        typeof value !== "string" ||
        !/^(0|[1-9]\d*)$/.test(value) ||
        !Number.isSafeInteger(Number(value))
      )
        throw Error();
      expected = Number(value);
    }
    if (head && status === 200) {
      source?.once("error", () => {});
      source?.destroy();
      response.body = Readable.from([]);
      return;
    }
    const limit = status >= 300 ? Math.min(maxBytes, 16384) : maxBytes;
    if ((expected !== undefined && expected > limit) || !source?.pipe) throw Error();
    let total = 0;
    const body = new Transform({
      transform(chunk, _encoding, done) {
        total += chunk.length;
        if (signal?.aborted || total > limit) done(Error("Backup response rejected"));
        else done(null, chunk);
      },
      flush(done) {
        done(
          expected !== undefined && total !== expected
            ? Error("Backup response rejected")
            : undefined,
        );
      },
    });
    const abort = () => body.destroy(Error("Backup response rejected"));
    body.on("error", () => {});
    source.once("error", abort);
    body.once("close", () => {
      signal?.removeEventListener("abort", abort);
      source.destroy();
    });
    signal?.addEventListener("abort", abort, { once: true });
    response.body = body;
    source.pipe(body);
    if (signal?.aborted) abort();
  } catch {
    source?.destroy();
    throw Error("Backup response rejected");
  }
}

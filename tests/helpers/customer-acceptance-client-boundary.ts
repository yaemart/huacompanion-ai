import assert from "node:assert/strict";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

export async function acceptanceClientBoundary() {
  let sourceHits = 0,
    targetHits = 0;
  const target = createServer((req, res) => {
    targetHits++;
    req.resume();
    res.end("fictional loopback target");
  });
  await new Promise<void>((r) => target.listen(0, "127.0.0.1", r));
  const location = target.address();
  assert.ok(location && typeof location !== "string");
  const targetURL = `http://127.0.0.1:${location.port}/target`;
  const source = createServer((req, res) => {
    sourceHits++;
    req.resume();
    res.writeHead(307, { location: targetURL });
    res.end();
  });
  await new Promise<void>((r) => source.listen(0, "127.0.0.1", r));
  const origin = source.address();
  assert.ok(origin && typeof origin !== "string");
  try {
    assert.equal((await fetch(targetURL)).status, 200, "loopback positive control");
    targetHits = 0;
    await assert.rejects(
      () =>
        fetch(`http://127.0.0.1:${origin.port}/redirect`, {
          method: "POST",
          body: "fictional private request body",
        }),
      TypeError,
    );
    assert.equal(sourceHits, 1);
    assert.equal(targetHits, 0, "acceptance client never forwards redirected request bodies");
  } finally {
    await Promise.all(
      [source, target].map(
        (server) =>
          new Promise<void>((r) => {
            server.close(() => r());
            server.closeAllConnections();
          }),
      ),
    );
  }
  console.log(
    "PASS D4c actual acceptance client allows loopback and rejects307 without forwarding body",
  );
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await acceptanceClientBoundary();

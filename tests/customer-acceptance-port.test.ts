import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:net";
import { acceptancePortAvailable } from "./helpers/customer-acceptance-server.ts";

test("acceptance refuses an occupied port before sending requests to another application", async () => {
  const occupied = createServer();
  await new Promise<void>((r) => occupied.listen(0, "127.0.0.1", r));
  const address = occupied.address();
  assert.ok(address && typeof address !== "string");
  try {
    await assert.rejects(() => acceptancePortAvailable(address.port), { code: "EADDRINUSE" });
  } finally {
    await new Promise<void>((r) => occupied.close(() => r()));
  }
  await acceptancePortAvailable(address.port);
});

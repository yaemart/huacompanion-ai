import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { customerHash } from "../../src/lib/customer";
import { verifyCustomer } from "../../src/server/customer/service";

export async function nativePool(p: Payload) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const handle = randomBytes(32).toString("hex"),
    token = randomBytes(32).toString("hex");
  await p.create({
    collection: "customer-challenges",
    data: {
      email: `${randomUUID()}@example.invalid`,
      handle,
      tokenHash: customerHash(token),
      expiresAt: new Date(Date.now() + 600000).toISOString(),
      attempts: 0,
    },
  });
  const held: { release(): void }[] = [];
  let pending: ReturnType<typeof verifyCustomer> | undefined,
    settled = false;
  try {
    const reserved = pool.totalCount - pool.idleCount;
    const available = pool.options.max! - reserved;
    assert.ok(
      available > 1,
      "fixture leaves one usable connection after adapter-owned reservations",
    );
    for (let i = 1; i < available; i++) held.push(await pool.connect());
    pending = verifyCustomer(p, { handle, token });
    void pending
      .finally(() => {
        settled = true;
      })
      .catch(() => undefined);
    const deadline = Date.now() + 10000;
    while (!settled && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(
      pool.waitingCount,
      0,
      "native gate must use the already-held creation transaction connection",
    );
    assert.equal(settled, true);
    assert.ok((await pending).token);
  } finally {
    held.forEach((client) => client.release());
    await pending?.catch(() => undefined);
  }
  console.log(
    "PASS D4c native verification finishes with only its creation transaction connection available",
  );
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { confirmFixture } from "./customer-confirm-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { customerTransaction } from "../../src/server/customer/service";
export async function customerConfirmHTTP(
  p: Payload,
  admin: Staff,
  base: string,
  staffHeaders: Record<string, string>,
) {
  const f = await confirmFixture(p, admin),
    pool = (p.db as unknown as PostgresAdapter).pool;
  const headers = {
    cookie: `hua-customer=${f.customer.token}`,
    origin: base,
    "content-type": "application/json",
  };
  const post = (body: unknown, h: Record<string, string> = headers) =>
    fetch(base + "/api/business/customer", {
      method: "POST",
      headers: h,
      body: JSON.stringify(body),
    });
  const before = await databaseFingerprints(pool);
  for (const body of [
    { quote: f.quote.id, key: randomUUID() },
    { ...f.input, action: "approve" },
    { ...f.input, extra: true },
    { ...f.input, quote: String(f.quote.id) },
  ]) {
    const response = await post(body);
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal(
    (await post(f.input, { ...staffHeaders, origin: base, "content-type": "application/json" }))
      .status,
    401,
  );
  assert.equal((await post(f.input, { ...headers, origin: "http://invalid.example" })).status, 403);
  assert.equal(
    (await post({ ...f.input, expectedCustomerID: f.customer.account.id + 100000 })).status,
    403,
  );
  assert.deepEqual(await databaseFingerprints(pool), before);
  const response = await post(f.input);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  await response.body?.cancel();
  const committed = await databaseFingerprints(pool),
    replay = await post(f.input);
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), { case: f.c.id, quote: f.quote.id, duplicate: true });
  assert.deepEqual(await databaseFingerprints(pool), committed);
  const g = await confirmFixture(p, admin);
  let release!: () => void, ready!: () => void;
  const gate = new Promise<void>((r) => (release = r)),
    entered = new Promise<void>((r) => (ready = r));
  const protectedTables = (await databaseFingerprints(pool)).filter(
    (t) => t.table !== "customer_sessions",
  );
  const logout = customerTransaction(p, async (req) => {
    await p.update({
      collection: "customer-sessions",
      id: g.customer.session.id,
      req,
      data: { revokedAt: new Date().toISOString() },
    });
    ready();
    await gate;
  });
  await entered;
  const waiting = post(g.input, {
    cookie: `hua-customer=${g.customer.token}`,
    origin: base,
    "content-type": "application/json",
  });
  try {
    const deadline = Date.now() + 10000;
    while (
      !(
        await pool.query(
          "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=726281 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
        )
      ).rowCount
    ) {
      assert.ok(Date.now() < deadline);
      await new Promise((r) => setTimeout(r, 10));
    }
  } finally {
    release();
  }
  await logout;
  const status = (await waiting).status;
  assert.equal(status, 401);
  assert.equal(
    (await p.count({ collection: "service-events", where: { serviceCase: { equals: g.c.id } } }))
      .totalDocs,
    0,
  );
  assert.equal(
    (
      await p.count({
        collection: "customer-access-receipts",
        where: { customer: { equals: g.customer.account.id } },
      })
    ).totalDocs,
    0,
  );
  assert.deepEqual(await databaseFingerprints(pool, protectedTables), protectedTables);
  console.log(
    "PASS B3b actual HTTP: strict action/body, identity/origin, no-store, committed body loss replay and native session revocation after actual lock wait",
  );
}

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
export async function customerConfirmReviewHTTP(p: Payload, admin: Staff, base: string) {
  const failures: unknown[] = [];
  const check = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      console.log(`PASS B3b review HTTP: ${name}`);
    } catch (error) {
      failures.push(error);
      console.log(`FAIL B3b review HTTP: ${name}: ${String(error)}`);
    }
  };
  const pool = (p.db as unknown as PostgresAdapter).pool;
  await check(
    "frozen strict body after cookie switch403, no downgrade, original portal format retained",
    async () => {
      const f = await confirmFixture(p, admin),
        legacy = await (await import("./customer-business-fixture")).businessCustomer(p, false);
      await p.create({
        collection: "customer-inquiry-links",
        data: {
          customer: legacy.account.id,
          inquiry: f.inquiry.id,
          active: true,
          verificationReason: "Fictional eligible legacy contact",
          verifiedBy: admin.id,
          verifiedAt: new Date().toISOString(),
          dedupe: randomUUID(),
        },
      });
      const post = (body: unknown) =>
        fetch(base + "/api/business/customer", {
          method: "POST",
          headers: {
            cookie: `hua-customer=${legacy.token}`,
            origin: base,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        });
      const before = await databaseFingerprints(pool);
      assert.equal((await post(f.input)).status, 403);
      assert.equal((await post({ ...f.input, expectedCustomerID: legacy.account.id })).status, 404);
      assert.equal(
        (
          await post({
            quote: f.quote.id,
            key: randomUUID(),
            expectedCustomerID: legacy.account.id,
          })
        ).status,
        400,
      );
      assert.equal(
        (await post({ action: "approve", quote: f.quote.id, key: randomUUID() })).status,
        400,
      );
      assert.deepEqual(await databaseFingerprints(pool), before);
      const old = await post({ action: "confirm", quote: f.quote.id, key: randomUUID() });
      assert.equal(old.status, 200);
      assert.deepEqual(await old.json(), { case: f.c.id, quote: f.quote.id });
      assert.equal(
        (await p.findByID({ collection: "service-quotes", id: f.quote.id, depth: 0 })).confirmedBy,
        legacy.account.id,
      );
    },
  );
  await check("hidden quote and absent quote responses have identical404 body", async () => {
    const f = await confirmFixture(p, admin);
    const post = (quote: number) =>
      fetch(base + "/api/business/customer", {
        method: "POST",
        headers: {
          cookie: `hua-customer=${f.customer.token}`,
          origin: base,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          ...f.input,
          quote,
          expectedQuoteUpdatedAt: new Date(0).toISOString(),
        }),
      });
    const response = await post(f.quote.id + 1000000),
      body = await response.text();
    assert.equal(response.status, 404);
    for (const data of [{ status: "draft" as const }, { status: "sent" as const, sentAt: null }]) {
      await p.update({ collection: "service-quotes", id: f.quote.id, data });
      const before = await databaseFingerprints(pool);
      const hidden = await post(f.quote.id);
      assert.equal(hidden.status, 404);
      assert.equal(hidden.headers.get("cache-control"), "no-store");
      assert.equal(await hidden.text(), body);
      assert.deepEqual(await databaseFingerprints(pool), before);
    }
  });
  if (failures.length) throw new AggregateError(failures, "B3b actual HTTP regressions");
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { businessCustomer, businessCase, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
export async function customerBusinessHTTP(
  p: Payload,
  admin: Staff,
  base: string,
  staffHeaders: Record<string, string>,
) {
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  const customer = await businessCustomer(p),
    other = await businessCustomer(p),
    f = await businessCase(p, admin);
  await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
  const headers = { cookie: `hua-customer=${customer.token}` };
  const get = (query = "", h: Record<string, string> = headers) =>
    fetch(base + "/api/business/customer" + query, { headers: h });
  const pool = (p.db as unknown as PostgresAdapter).pool,
    before = await databaseFingerprints(pool);
  const r = await get();
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const data = await r.json();
  assert.equal(data.totalDocs, 1);
  assert.equal(data.docs[0].id, f.c.id);
  assert.equal(data.docs[0].inquiry, undefined);
  assert.equal(data.docs[0].internalArrangement, undefined);
  const quotes = await get(`?resource=quotes&caseID=${f.c.id}&limit=25`);
  assert.equal(quotes.status, 200);
  const q = await quotes.json();
  assert.equal(q.totalDocs, 1);
  assert.equal(q.docs[0].updatedAt, f.quote.updatedAt);
  assert.equal(q.docs[0].internalCostMinor, undefined);
  for (const query of [
    "?resource=bad",
    "?resource=cases&resource=quotes",
    "?caseID=1",
    "?resource=quotes&caseID=1e0",
    "?unknown=1",
    "?limit=101",
  ]) {
    const rejected = await get(query);
    assert.equal(rejected.status, 400, query);
    assert.equal(rejected.headers.get("cache-control"), "no-store");
  }
  assert.equal((await get("", staffHeaders)).status, 401);
  assert.equal((await get("", {})).status, 401);
  const hidden = await get(`?resource=quotes&caseID=${f.c.id}`, {
    cookie: `hua-customer=${other.token}`,
  });
  assert.equal(hidden.status, 404);
  const denied = await fetch(base + "/api/business/customer", {
    method: "POST",
    headers: { ...headers, origin: base, "content-type": "application/json" },
    body: JSON.stringify({ quote: f.quote.id, key: randomUUID() }),
  });
  assert.equal(
    denied.status,
    503,
    "new track must not fall through old confirmation while B3b is pending",
  );
  assert.deepEqual(await databaseFingerprints(pool), before);
  const legacy = await businessCustomer(p, false);
  const badLegacy = await fetch(base + "/api/business/customer", {
    method: "POST",
    headers: {
      cookie: `hua-customer=${legacy.token}`,
      origin: base,
      "content-type": "application/json",
    },
    body: JSON.stringify({ key: randomUUID() }),
  });
  assert.equal(badLegacy.status, 400);
  assert.equal(
    (
      await get("?resource=quotes&caseID=999999999999999999999", {
        cookie: `hua-customer=${legacy.token}`,
      })
    ).status,
    400,
  );
  await p.update({
    collection: "customer-sessions",
    id: customer.session.id,
    data: { revokedAt: new Date().toISOString() },
  });
  const revoked = await get();
  assert.equal(revoked.status, 401);
  assert.equal(revoked.headers.get("cache-control"), "no-store");
  console.log(
    "PASS B3a actual HTTP: scoped no-store reads, strict queries, private fields, other account/employee denied and new-track confirmation closed",
  );
}

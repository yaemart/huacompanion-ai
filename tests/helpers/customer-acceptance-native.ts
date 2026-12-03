import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { customerHash } from "../../src/lib/customer";
import { acceptancePost, acceptanceBase } from "./customer-acceptance-server";
import { databaseFingerprints } from "./database-fingerprints";

async function challenge(p: Payload, email = `${randomUUID()}@example.invalid`) {
  const token = randomBytes(32).toString("hex"),
    handle = randomBytes(32).toString("hex");
  const record = await p.create({
    collection: "customer-challenges",
    data: {
      email,
      handle,
      tokenHash: customerHash(token),
      expiresAt: new Date(Date.now() + 600000).toISOString(),
      attempts: 0,
    },
  });
  return { email, record, body: { action: "verify", handle, token } };
}

export async function acceptanceNative(p: Payload) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const unavailable = await databaseFingerprints(pool);
  assert.equal(
    (
      await acceptancePost("/api/customer", {
        action: "request",
        email: `${randomUUID()}@example.invalid`,
      })
    ).status,
    503,
    "acceptance does not enable mail request delivery",
  );
  assert.deepEqual(await databaseFingerprints(pool), unavailable);
  const email = `${randomUUID()}@example.invalid`;
  const token = randomBytes(32).toString("hex"),
    handle = randomBytes(32).toString("hex");
  await p.create({
    collection: "customer-challenges",
    data: {
      email,
      handle,
      tokenHash: customerHash(token),
      expiresAt: new Date(Date.now() + 600000).toISOString(),
      attempts: 0,
    },
  });
  const r = await acceptancePost("/api/customer", { action: "verify", handle, token });
  assert.equal(r.status, 200, "actual verify HTTP creates native account without external email");
  const account = (
    await p.find({ collection: "customer-accounts", where: { email: { equals: email } } })
  ).docs[0];
  const markers = await p.find({
    collection: "customer-access-cutovers",
    where: { customer: { equals: account.id } },
  });
  assert.equal(markers.totalDocs, 1);
  const cookie = r.headers.get("set-cookie")!.split(";")[0];
  const empty = await fetch(
    acceptanceBase + `/api/business/customer?resource=cases&expectedCustomerID=${account.id}`,
    { headers: { cookie } },
  );
  assert.equal(empty.status, 200);
  const page = await empty.json();
  assert.equal(page.totalDocs, 0);
  assert.deepEqual(page.docs, []);
  assert.equal(markers.docs[0].kind, "native");
  assert.equal(
    markers.docs[0].baselineDigest,
    "4e60a0deda7ee9d829904e581ebb31ee4b4a9ae1797281044a27ed0f698a9420",
  );
  assert.deepEqual(markers.docs[0].coverage, []);
  assert.deepEqual(markers.docs[0].reviewCases, []);
  assert.equal(
    (
      await pool.query("SELECT count(*)::int AS n FROM customer_sessions WHERE customer_id=$1", [
        account.id,
      ])
    ).rows[0].n,
    1,
  );
  console.log("PASS D4c actual verify HTTP creates one native account/marker/session");
  const old = await p.create({
    collection: "customer-accounts",
    data: {
      email: `${randomUUID()}@example.invalid`,
      active: true,
      verifiedAt: new Date().toISOString(),
    },
  });
  const existing = await challenge(p, old.email);
  assert.equal((await acceptancePost("/api/customer", existing.body)).status, 200);
  assert.equal(
    (
      await p.count({
        collection: "customer-access-cutovers",
        where: { customer: { equals: old.id } },
      })
    ).totalDocs,
    0,
  );
  for (const table of ["customer_access_cutovers", "customer_sessions"]) {
    const failing = await challenge(p);
    const before = await databaseFingerprints(pool);
    await pool.query(
      "CREATE FUNCTION d4c_fail_native() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'd4c native transaction failure'; END $$",
    );
    await pool.query(
      `CREATE TRIGGER d4c_failure BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION d4c_fail_native()`,
    );
    try {
      assert.equal((await acceptancePost("/api/customer", failing.body)).status, 503);
      assert.deepEqual(await databaseFingerprints(pool), before);
    } finally {
      await pool.query(`DROP TRIGGER d4c_failure ON ${table}`);
      await pool.query("DROP FUNCTION d4c_fail_native()");
    }
    assert.equal(
      (await acceptancePost("/api/customer", failing.body)).status,
      200,
      "rolled-back challenge remains usable",
    );
  }
  console.log(
    "PASS D4c existing account stays legacy; real marker/session SQL failures roll back account, challenge and session, retry succeeds",
  );
}

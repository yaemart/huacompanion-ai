import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { AcceptanceFixture } from "./customer-acceptance-fixtures";
import { businessCase } from "./customer-business-fixture";
import { legacyFixture } from "./customer-legacy-races";
import { databaseFingerprints } from "./database-fingerprints";
import { acceptancePost } from "./customer-acceptance-server";

export async function acceptanceRaces(f: AcceptanceFixture) {
  const pool = (f.p.db as unknown as PostgresAdapter).pool;
  const headers = { cookie: "hua-customer=" + f.a.token };
  const waiters = async (n: number) => {
    const deadline = Date.now() + 10000;
    while (true) {
      const rows = await pool.query(
        "SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND objid=726281 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
      );
      if (rows.rows[0].n >= n) return;
      assert.ok(Date.now() < deadline, "actual HTTP PostgreSQL lock queue");
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  for (const winner of ["revoke", "confirm"] as const) {
    const c = await businessCase(f.p, f.admin);
    const view = await f.act(
      await f.grant(f.a.account.id, c.c.id, "view", { view: 0, confirm: 0 }),
    );
    const confirm = await f.act(
      await f.grant(f.a.account.id, c.c.id, "confirm-quote", view.revisions),
    );
    const revoke = {
      action: "revoke-capability",
      operationKey: randomUUID(),
      expectedActorID: f.admin.id,
      customerID: f.a.account.id,
      target: { kind: "service-case", id: c.c.id },
      capability: "view",
      expected: confirm.revisions,
      reason: "Fictional last view withdrawal concurrent with confirmation",
    };
    const input = {
      action: "confirm",
      quote: c.quote.id,
      key: randomUUID(),
      expectedCustomerID: f.a.account.id,
      expectedQuoteUpdatedAt: c.quote.updatedAt,
    };
    const requests = {
      revoke: () => acceptancePost("/api/customer/access", revoke, f.headers),
      confirm: () => acceptancePost("/api/business/customer", input, headers),
    };
    const blocker = await pool.connect();
    let first: Promise<Response> | undefined, second: Promise<Response> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT pg_advisory_xact_lock(726281)");
      first = requests[winner]();
      await waiters(1);
      second = requests[winner === "revoke" ? "confirm" : "revoke"]();
      await waiters(2);
    } finally {
      await blocker.query("COMMIT");
      blocker.release();
    }
    const responses = await Promise.all([first, second]);
    assert.deepEqual(
      responses.map((r) => r.status),
      winner === "revoke" ? [200, 404] : [200, 200],
    );
    const events = await f.p.count({
      collection: "service-events",
      where: { and: [{ serviceCase: { equals: c.c.id } }, { action: { equals: "confirm" } }] },
    });
    assert.equal(events.totalDocs, winner === "revoke" ? 0 : 1);
    const committed = await databaseFingerprints(pool);
    assert.equal((await acceptancePost("/api/business/customer", input, headers)).status, 404);
    assert.deepEqual(await databaseFingerprints(pool), committed);
  }
  const changed = await businessCase(f.p, f.admin);
  const view = await f.act(
    await f.grant(f.a.account.id, changed.c.id, "view", { view: 0, confirm: 0 }),
  );
  await f.act(await f.grant(f.a.account.id, changed.c.id, "confirm-quote", view.revisions));
  const updated = await f.p.update({
    collection: "service-quotes",
    id: changed.quote.id,
    data: { title: "Fictional explicitly revised quote" },
  });
  const input = {
    action: "confirm",
    quote: changed.quote.id,
    key: randomUUID(),
    expectedCustomerID: f.a.account.id,
    expectedQuoteUpdatedAt: changed.quote.updatedAt,
  };
  const before = await databaseFingerprints(pool);
  assert.equal((await acceptancePost("/api/business/customer", input, headers)).status, 409);
  assert.deepEqual(await databaseFingerprints(pool), before);
  assert.equal(
    (
      await acceptancePost(
        "/api/business/customer",
        { ...input, key: randomUUID(), expectedQuoteUpdatedAt: updated.updatedAt },
        headers,
      )
    ).status,
    200,
  );
  const legacy = await legacyFixture(f.p, f.admin);
  assert.equal(
    (
      await acceptancePost("/api/business/customer", legacy.input, {
        cookie: "hua-customer=" + legacy.customer.token,
      })
    ).status,
    200,
  );
  const history = await databaseFingerprints(pool);
  const duplicate = await acceptancePost("/api/business/customer", legacy.input, {
    cookie: "hua-customer=" + legacy.customer.token,
  });
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).duplicate, true);
  assert.deepEqual(await databaseFingerprints(pool), history);
  assert.equal(
    (
      await acceptancePost(
        "/api/customer",
        { action: "logout" },
        { cookie: "hua-customer=" + f.b.token },
      )
    ).status,
    200,
  );
  const loggedOut = await databaseFingerprints(pool);
  assert.equal(
    (await acceptancePost("/api/business/customer", input, { cookie: "hua-customer=" + f.b.token }))
      .status,
    401,
  );
  assert.deepEqual(await databaseFingerprints(pool), loggedOut);
  console.log(
    "PASS D4c actual HTTP last-view revoke/confirm both lock orders, revised quote409 then fresh consent, legacy duplicate and native logout401",
  );
}

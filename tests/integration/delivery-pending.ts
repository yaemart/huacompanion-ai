import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { quoteCommandPreflight } from "../helpers/quote-command-preflight.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import {
  acceptanceBase,
  acceptancePost,
  acceptanceServer,
} from "../helpers/customer-acceptance-server";

await quoteCommandPreflight();
const token = process.env.HUA_DELIVERY_STORAGE_RUN_ID;
assert.match(token ?? "", /^[a-f0-9]{32}$/);
assert.equal(token, process.env.HUA_CRM_RESTORE_RUN_ID);
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const url = "/api/business/delivery";
let server: Awaited<ReturnType<typeof acceptanceServer>> | undefined;
try {
  assert.equal(
    (await db.query("SELECT delivery_storage_owner($1) AS ok", [token])).rows[0].ok,
    true,
  );
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { quoteConfirmFixture } = await import("../helpers/quote-confirm-fixture");
    const { confirmQuoteV3 } = await import("../../src/server/customer/quote-v3-confirm");
    const old = await quoteConfirmFixture(p);
    await confirmQuoteV3(p, old.principal, old.body);
    const { verifyDeliveryUpgrade } = await import("../helpers/delivery-storage-fixture");
    await verifyDeliveryUpgrade(db);
    // An intact historical record signed under a different key must fail verification independently.
    const signingKey = p.secret;
    let damagedID: number;
    try {
      p.secret = randomUUID();
      const damaged = await quoteConfirmFixture(p);
      await confirmQuoteV3(p, damaged.principal, damaged.body);
      damagedID = damaged.x.saved.case;
    } finally {
      p.secret = signingKey;
    }
    // Put the next valid pending case beyond the service's internal 64-case scan.
    const { businessCase } = await import("../helpers/customer-business-fixture");
    for (let index = 0; index < 65; index++) await businessCase(p, old.x.f.admin);
    const fresh = await quoteConfirmFixture(p);
    const f = fresh.x.f;
    const { confirmFixture } = await import("../helpers/customer-confirm-fixture");
    const { confirmQuote } = await import("../../src/server/business/service");
    const legacy = await confirmFixture(p, f.admin);
    await confirmQuote(p, legacy.customer.identity, legacy.input);
    const login = async (email: string) => {
      const auth = await p.login({ collection: "staff", data: { email, password: f.password } });
      return { authorization: "JWT " + auth.token };
    };
    const admin = await login(f.admin.email),
      owner = await login(f.operator.email),
      manager = await login(f.manager.email),
      peer = await login(f.other.email);
    const { listPendingDeliveries, readItemizationState } =
      await import("../../src/server/delivery/pending");
    const administrativeActor = f.actors.get(f.admin.id)!;
    const affected = old.x.saved.case;
    const unrelated = fresh.x.saved.case;
    // Put the bad pointer in the same scan page as the still-sent case.
    const brokenParent = f.neighbor.c.id;
    await db.query("UPDATE service_cases SET accepted_quote_id=$1 WHERE id=$2", [
      fresh.body.quote,
      brokenParent,
    ]);
    try {
      const review = await listPendingDeliveries(
        p,
        administrativeActor,
        { state: "needs-review", sort: "asc", limit: 25 },
        null,
      );
      assert.equal(
        (await readItemizationState(p, administrativeActor, unrelated)).state,
        "unconfirmed",
      );
      assert.ok(review.rows.some((r) => r.caseID === brokenParent));
      assert.ok(
        !review.rows.some((r) => r.caseID === unrelated),
        "a bad pointer on another case must not contaminate the list",
      );
      assert.equal(review.total, 2);
    } finally {
      await db.query("UPDATE service_cases SET accepted_quote_id=NULL WHERE id=$1", [brokenParent]);
    }
    const find = p.db.find.bind(p.db);
    let missing = false;
    p.db.find = (async (args: Parameters<typeof find>[0]) => {
      const result = await find(args);
      if (args.collection !== "service-quote-v3-receipts") return result;
      const docs = result.docs.filter((r) => !("quote" in r) || r.quote !== old.body.quote);
      if (docs.length !== result.docs.length) missing = true;
      return { ...result, docs, totalDocs: result.totalDocs - (result.docs.length - docs.length) };
    }) as typeof find;
    try {
      assert.equal(
        (await readItemizationState(p, administrativeActor, affected)).state,
        "needs-review",
      );
      assert.ok(missing);
    } finally {
      p.db.find = find;
    }
    server = await acceptanceServer();
    await server.restart();
    const get = async (query: string, headers: Record<string, string>, status = 200) => {
      const response = await fetch(acceptanceBase + url + query, { headers });
      assert.equal(response.status, status, query);
      assert.match(response.headers.get("cache-control") ?? "", /no-store/);
      return response.json();
    };
    await get("", {}, 401);
    const state = (id: number, auth = admin) => get("?caseID=" + id, auth);
    const previous = old.x.saved.case,
      current = fresh.x.saved.case;
    assert.equal(old.x.f.own.inquiry.name, f.own.inquiry.name);
    assert.notEqual(old.x.f.team.id, f.team.id);
    const before = await databaseFingerprints(db);
    assert.deepEqual(
      (await get("", admin)).rows.map((v: { caseID: number }) => v.caseID),
      [previous],
    );
    assert.equal((await state(previous)).state, "pending");
    assert.equal((await state(current, owner)).state, "unconfirmed");
    assert.equal((await state(legacy.c.id)).state, "legacy-review");
    assert.equal((await state(damagedID)).state, "needs-review");
    const review = await get("?state=needs-review", admin);
    assert.deepEqual(
      review.rows.map((r: { caseID: number }) => r.caseID),
      [damagedID],
    );
    await get("?caseID=" + previous, manager, 404);
    const dbName = (await db.query("SELECT current_database() AS name")).rows[0].name;
    assert.match(dbName, /^hua_crm_test_[a-f0-9]{32}$/);
    await db.query(`ALTER DATABASE "${dbName}" RESET hua.delivery_owner`);
    try {
      await get("", owner, 503);
    } finally {
      await db.query(`ALTER DATABASE "${dbName}" SET hua.delivery_owner TO '${token}'`);
    }
    assert.deepEqual(await databaseFingerprints(db), before);
    const confirm = () =>
      acceptancePost("/api/business/customer/quote-v3", fresh.body, {
        cookie: fresh.headers.get("cookie")!,
      });
    assert.equal((await confirm()).status, 200);
    const accepted = await databaseFingerprints(db);
    const first = await get("?limit=1", admin);
    const count = (await db.query("SELECT count(*)::int n FROM service_cases")).rows[0].n;
    const pairs = [];
    for (let sample = 0; sample < 3; sample++) {
      const start = performance.now();
      const listed = await get("?limit=1", admin);
      const checked = await get("?limit=1", admin);
      pairs.push(Math.round(performance.now() - start));
      assert.deepEqual(checked, listed);
      assert.deepEqual(checked, first);
    }
    console.log("PERF delivery list with recheck", { cases: count, pairMs: pairs });
    assert.equal(first.total, 2);
    assert.deepEqual(
      first.rows.map((r: { caseID: number }) => r.caseID),
      [previous],
    );
    assert.equal(first.nextCursor, previous);
    const second = await get("?limit=1&cursor=" + first.nextCursor, admin);
    assert.equal(second.total, 2);
    assert.deepEqual(
      second.rows.map((r: { caseID: number }) => r.caseID),
      [current],
    );
    assert.equal(second.nextCursor, null);
    assert.equal((await get("?sort=desc&limit=1", admin)).rows[0].caseID, current);
    const descPage = await get("?limit=1&sort=desc&cursor=" + current, admin);
    assert.equal(descPage.total, 2);
    assert.deepEqual(
      descPage.rows.map((r: { caseID: number }) => r.caseID),
      [previous],
    );
    assert.equal(descPage.nextCursor, null);
    assert.equal((await get("?state=all", admin)).total, 4);
    const scoped = await get("", manager);
    assert.deepEqual(
      scoped.rows.map((r: { caseID: number }) => r.caseID),
      [current],
    );
    assert.deepEqual(scoped, await get("", owner));
    assert.equal((await get("", peer)).total, 0);
    assert.equal((await state(current, manager)).state, "pending");
    assert.deepEqual(
      await get("?caseID=" + current, peer, 404),
      await get("?caseID=2147483647", peer, 404),
    );
    for (const q of [
      "?sort=sideways",
      "?cursor=0",
      "?limit=0",
      "?state=invalid",
      "?caseID=" + current + "&limit=1",
      "?state=pending&state=all",
      "?teamID=1",
    ])
      await get(q, owner, 400);
    assert.doesNotMatch(
      JSON.stringify(scoped),
      /signature|internalCost|PRIVATE|email|reviewReason|operationKey|secret|customerSummary/i,
    );
    const replay = await confirm();
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).duplicate, true);
    assert.deepEqual(await databaseFingerprints(db), accepted);
    const { withDeliveryTransaction } = await import("../../src/server/delivery/transaction");
    const { insertDeliveryFixture } = await import("../helpers/delivery-storage-fixture");
    const confirmation = (
      await db.query(
        "SELECT event_id FROM service_quote_v3_receipts WHERE customer_id=$1 AND operation_key=$2",
        [fresh.customer.account.id, fresh.body.key],
      )
    ).rows[0].event_id;
    await withDeliveryTransaction(
      p,
      {
        caseID: current,
        actorID: f.operator.id,
        actorKind: "staff",
        operationKey: randomUUID(),
        inputDigest: "a".repeat(64),
      },
      (req) =>
        insertDeliveryFixture(
          p,
          req,
          { caseID: current, quote: fresh.x.quote, staffID: f.operator.id, confirmation },
          f.operator.id,
        ),
    );
    const completed = await databaseFingerprints(db);
    assert.equal((await state(current, owner)).state, "itemized");
    assert.equal((await get("", owner)).total, 0);
    assert.equal((await get("?state=itemized", manager)).total, 1);
    assert.deepEqual(await databaseFingerprints(db), completed);
    await p.update({
      collection: "inquiries",
      id: f.own.inquiry.id,
      user: f.admin,
      data: { owner: f.other.id },
    });
    const transferred = await databaseFingerprints(db);
    await get("?caseID=" + current, owner, 404);
    assert.equal((await state(current, peer)).state, "itemized");
    assert.deepEqual(await databaseFingerprints(db), transferred);
    console.log(
      "PASS native GET and confirmation replay: new and predecessor cases, authorization, total, cursor, sort and refresh with zero writes",
    );
  } finally {
    await server?.close();
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import type { MigrateDownArgs } from "@payloadcms/db-postgres";
import { quoteCommandPreflight } from "../helpers/quote-command-preflight.mjs";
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
let server: Awaited<ReturnType<typeof acceptanceServer>> | undefined;
try {
  assert.equal((await db.query("SELECT delivery_storage_owner($1) ok", [token])).rows[0].ok, true);
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { resourceFixture } = await import("../helpers/delivery-resource-fixture");
    const x = await resourceFixture(p, db);
    const { f, manager, customer, source, principal } = x;
    const { caseID } = source;
    const customerID = customer.account.id;
    const path = "/api/business/customer/delivery";
    const cookie = (c: typeof customer) => ({ cookie: "hua-customer=" + c.token });
    const login = await p.login({
      collection: "staff",
      data: { email: f.manager.email, password: f.password },
    });
    const staff = { authorization: "JWT " + login.token };
    assert.equal(
      (await db.query("SELECT to_regclass('delivery_decisions')::text name")).rows[0].name,
      "delivery_decisions",
    );
    server = await acceptanceServer();
    await server.restart();
    const read = async (c: typeof customer, status = 200) => {
      const r = await fetch(acceptanceBase + path + "?caseID=" + caseID, { headers: cookie(c) });
      assert.equal(r.status, status);
      assert.equal(r.headers.get("cache-control"), "no-store");
      const result = await r.json();
      assert.doesNotMatch(
        JSON.stringify(result),
        /PRIVATE|evidence|contact|signature|SessionID|reason|cost|grantID/i,
      );
      return result;
    };
    const post = async (
      body: unknown,
      status = 200,
      headers: Record<string, string> = cookie(customer),
    ) => {
      const r = await acceptancePost(path, body, headers);
      assert.equal(r.status, status);
      assert.equal(r.headers.get("cache-control"), "no-store");
      return r.json();
    };
    await post({}, 401, staff);
    const { businessCustomer, businessGrant } =
      await import("../helpers/customer-business-fixture");
    const { changeDecisionGrant, readDecisionGrant } =
      await import("../../src/server/delivery/decision-grants");
    const { decideDelivery } = await import("../../src/server/delivery/decisions");
    const { readCaseProgress, closeCase } = await import("../../src/server/delivery/case-progress");
    const { authenticateAccessStaff } = await import("../../src/server/customer/access-auth");
    const { customerGrantAction } = await import("../../src/server/customer/access-command");
    const actor = await authenticateAccessStaff(p, new Headers(staff));
    const grant = (revision = 0, viewRevision = 1) => ({
      protocol: "delivery-decision-grant-v1",
      action: "grant",
      expectedActorID: f.manager.id,
      operationKey: randomUUID(),
      caseID,
      customerID,
      expectedRevision: revision,
      expectedViewRevision: viewRevision,
      basis: "self",
      evidence: "PRIVATE verified identity record",
      validUntil: f.at(24),
    });
    const body = (view: Awaited<ReturnType<typeof read>>) => ({
      ...view.items[0].target,
      protocol: "delivery-decision-v1",
      operationKey: randomUUID(),
      choice: "cancel",
      acceptCompleted: view.items[0].done,
      cancelRemaining: view.items[0].remaining,
      explicit: true,
      reason: "PRIVATE changed plans",
    });
    const initial = await read(customer);
    assert.equal(initial.canDecide, false);
    await post(body(initial), 403);
    const onlyView = await businessCustomer(p);
    const viewSource = await businessGrant(p, f.admin, onlyView.account.id, "service-case", caseID);
    const onlyConfirm = await businessCustomer(p);
    await businessGrant(
      p,
      f.admin,
      onlyConfirm.account.id,
      "service-case",
      caseID,
      "confirm-quote",
    );
    await post(body(await read(onlyView)), 403, cookie(onlyView));
    await read(onlyConfirm, 404);
    await post(body(initial), 404, cookie(onlyConfirm));
    const legacy = await businessCustomer(p, false);
    const link = await p.create({
      collection: "customer-inquiry-links",
      data: {
        customer: legacy.account.id,
        inquiry: f.own.inquiry.id,
        active: true,
        verificationReason: "Fictional old authorization",
        verifiedBy: f.admin.id,
        verifiedAt: new Date().toISOString(),
        dedupe: randomUUID(),
      },
    });
    assert.equal((await read(legacy)).canDecide, false);
    await post(body(await read(legacy)), 403, cookie(legacy));
    await assert.rejects(
      changeDecisionGrant(p, manager, { ...grant(), customerID: legacy.account.id }),
      { status: 409 },
    );
    const imported = await businessGrant(p, f.admin, legacy.account.id, "service-case", caseID);
    const marker = await db.query(
      `INSERT INTO customer_access_cutovers(customer_id,kind,applied_by_id,revision,applied_at,baseline_digest,coverage,review_cases)
       VALUES ($1,'import',$2,1,now(),repeat('0',64),'[]','[]') RETURNING id`,
      [legacy.account.id, f.admin.id],
    );
    await db.query(
      "UPDATE customer_grant_sources SET kind='legacy-import',legacy_link_id=$1,cutover_id=$2 WHERE id=$3",
      [link.id, marker.rows[0].id, imported.source.id],
    );
    assert.equal((await read(legacy)).canDecide, false);
    await assert.rejects(
      changeDecisionGrant(p, manager, { ...grant(), customerID: legacy.account.id }),
      { status: 409 },
    );
    const subject = onlyView.account.id;
    const expiry = new Date(Date.now() + 3000).toISOString();
    await changeDecisionGrant(p, manager, { ...grant(), customerID: subject, validUntil: expiry });
    const short = body(await read(onlyView));
    await db.query(
      "SELECT pg_sleep(GREATEST(0,extract(epoch FROM $1::timestamptz-clock_timestamp())+0.05))",
      [expiry],
    );
    await post(short, 403, cookie(onlyView));
    assert.equal((await readDecisionGrant(p, manager, caseID, subject)).active, false);
    await changeDecisionGrant(p, manager, { ...grant(1), customerID: subject });
    await db.query(
      `INSERT INTO customer_grant_sources(grant_id,kind,evidence,reason,created_by_id,granted_at)
      VALUES($1,'independent','Second source evidence','Second verification',$2,now())`,
      [viewSource.grant.id, f.admin.id],
    );
    await db.query(
      "UPDATE customer_grant_sources SET revoked_at=now(),revoked_by_id=$1,revocation_reason='First source removed' WHERE id=$2",
      [f.admin.id, viewSource.source.id],
    );
    assert.equal((await read(onlyView)).canDecide, true);
    await assert.rejects(
      changeDecisionGrant(p, f.actor, { ...grant(), expectedActorID: f.operator.id }),
      { status: 403 },
    );
    await assert.rejects(
      changeDecisionGrant(p, f.actors.get(f.foreignManager.id)!, {
        ...grant(),
        expectedActorID: f.foreignManager.id,
      }),
      { status: 404 },
    );
    await assert.rejects(changeDecisionGrant(p, manager, { ...grant(), evidence: " " }), {
      status: 400,
    });
    await assert.rejects(changeDecisionGrant(p, manager, { ...grant(), validUntil: f.at(-1) }), {
      status: 409,
    });
    console.log(
      "PASS view alone, confirm alone, legacy authorization and staff impersonation rejected",
    );
    const first = grant();
    const receipt = await changeDecisionGrant(p, manager, first);
    assert.deepEqual(await changeDecisionGrant(p, manager, first), receipt);
    await assert.rejects(changeDecisionGrant(p, manager, { ...first, basis: "representative" }), {
      status: 409,
    });
    const stale = body(await read(customer));
    await assert.rejects(decideDelivery(p, manager as unknown as typeof principal, stale), {
      status: 401,
    });
    const revoke = {
      protocol: first.protocol,
      action: "revoke",
      operationKey: randomUUID(),
      caseID,
      customerID,
      expectedActorID: f.manager.id,
      expectedRevision: 1,
      reason: "PRIVATE authority withdrawn",
    };
    await changeDecisionGrant(p, manager, revoke);
    await post(stale, 403);
    await changeDecisionGrant(p, manager, grant(2));
    await post(stale, 409);
    const access = {
      expectedActorID: f.manager.id,
      customerID,
      target: { kind: "service-case", id: caseID },
      capability: "view",
      reason: "Fictional view source change",
    };
    const remove = {
      ...access,
      action: "revoke-capability",
      operationKey: randomUUID(),
      expected: { view: 1, confirm: 1 },
    };
    const removed = await customerGrantAction(p, actor, remove);
    assert.equal(removed.changedCount, 2);
    await read(customer, 404);
    await post(stale, 404);
    await customerGrantAction(p, actor, {
      ...access,
      action: "grant",
      origin: { kind: "independent" },
      expected: removed.revisions,
      operationKey: randomUUID(),
      evidence: "Fictional new verification",
    });
    assert.equal((await read(customer)).canDecide, false);
    await post(stale, 403);
    assert.equal((await customerGrantAction(p, actor, remove)).replayed, true);
    assert.equal((await db.query("SELECT * FROM delivery_grant_lapses")).rowCount, 1);
    await changeDecisionGrant(p, manager, grant(3, 3));
    const offer = await read(customer);
    assert.equal(offer.canDecide, true);
    const input = body(offer);
    const { customerHash } = await import("../../src/lib/customer");
    const secondToken = randomUUID().replaceAll("-", "").repeat(2);
    const secondSession = await p.create({
      collection: "customer-sessions",
      data: { customer: customerID, tokenHash: customerHash(secondToken), expiresAt: f.at(1) },
    });
    const secondHeaders = { cookie: "hua-customer=" + secondToken };
    await post(input, 409, secondHeaders);
    await p.update({
      collection: "customer-sessions",
      id: secondSession.id,
      data: { expiresAt: f.at(-1) },
    });
    await post(input, 401, secondHeaders);
    await post(input, 403, cookie(onlyView));
    for (const invalid of [
      { explicit: false },
      { reason: " " },
      { choice: "confirm" },
      { accepted: 2 },
      { customerSessionID: customer.session.id },
    ])
      await post({ ...input, ...invalid }, 400);
    await post({ ...input, proposalDigest: "0".repeat(64) }, 409);
    await post({ ...input, expectedCustomerID: legacy.account.id }, 403);
    console.log(
      "PASS manager scope, grant/revoke, last-view cascade, no revival, unchanged access receipt and stale offer",
    );
    const stamp = (await db.query("SELECT signature FROM delivery_receipts")).rows[0].signature;
    await db.query("ALTER TABLE delivery_receipts DISABLE TRIGGER delivery_write");
    try {
      await db.query("UPDATE delivery_receipts SET signature=repeat('0',64)");
      const damaged = await Promise.all([
        fetch(acceptanceBase + path + "?caseID=" + caseID, { headers: cookie(customer) }),
        acceptancePost(path, input, cookie(customer)),
      ]);
      assert.deepEqual(
        damaged.map((r) => r.status),
        [503, 503],
      );
    } finally {
      await db.query("UPDATE delivery_receipts SET signature=$1", [stamp]);
      await db.query("ALTER TABLE delivery_receipts ENABLE TRIGGER delivery_write");
    }
    await db.query(`CREATE FUNCTION reject_decision() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced audit failure'; END $$;
 CREATE TRIGGER reject_decision BEFORE INSERT ON delivery_decision_events FOR EACH ROW EXECUTE FUNCTION reject_decision()`);
    await post(input, 503);
    assert.equal((await db.query("SELECT * FROM delivery_decisions")).rowCount, 0);
    await db.query("DROP TRIGGER reject_decision ON delivery_decision_events");
    const other = { ...input, operationKey: randomUUID() };
    const parallel = await Promise.all(
      [input, other].map((v) => acceptancePost(path, v, cookie(customer))),
    );
    assert.deepEqual(parallel.map((r) => r.status).sort(), [200, 409]);
    const win = parallel.findIndex((r) => r.status === 200);
    const saved = await parallel[win].json();
    const original = [input, other][win];
    assert.equal(saved.status, "cancelled");
    assert.equal((await db.query("SELECT * FROM delivery_decisions")).rowCount, 1);
    assert.equal((await db.query("SELECT * FROM delivery_decision_events")).rowCount, 1);
    await server.restart();
    assert.deepEqual(await post(original), saved);
    await post({ ...original, reason: "Changed" }, 409);
    const progress = await readCaseProgress(p, manager, caseID);
    assert.equal(progress.items[0].status, "cancelled");
    const close = {
      ...source,
      protocol: "delivery-close-v1",
      expectedActorID: f.manager.id,
      operationKey: randomUUID(),
      progressDigest: progress.progressDigest,
      aftercare: "PRIVATE archive",
    };
    assert.equal((await closeCase(p, manager, close)).stage, "cancelled");
    assert.deepEqual(await post(original), saved);
    assert.equal((await read(customer)).items[0].status, "cancelled");
    const { down } = await import("../../src/migrations/20261217_080000_delivery_decisions");
    await db.query("BEGIN");
    try {
      await assert.rejects(
        down({ db: { execute: (q: string) => db.query(q) } } as unknown as MigrateDownArgs),
        /Preserve delivery history/,
      );
    } finally {
      await db.query("ROLLBACK");
    }
    await assert.rejects(
      db.query("DELETE FROM delivery_grant_lapses"),
      /Preserve delivery view loss/,
    );
    await db.query("ALTER TABLE delivery_decision_events DISABLE TRIGGER delivery_write");
    try {
      await db.query("UPDATE delivery_decision_events SET signature='tampered'");
    } finally {
      await db.query("ALTER TABLE delivery_decision_events ENABLE TRIGGER delivery_write");
    }
    await read(customer, 503);
    await post(original, 503);
    await assert.rejects(decideDelivery(p, principal, original), { status: 503 });
    await assert.rejects(readCaseProgress(p, manager, caseID), { status: 503 });
    console.log(
      "PASS native HTTP two portals, audit rollback, replay across restart, all-cancelled closure",
    );
  } finally {
    await server?.close();
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";
import {
  acceptanceBase,
  acceptancePost,
  acceptanceServer,
} from "../helpers/customer-acceptance-server";
await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-outflow-http");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let server: Awaited<ReturnType<typeof acceptanceServer>> | undefined;
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { attemptFixture } = await import("../helpers/finance-refund-attempts");
    const { accessFixture } = await import("../helpers/finance-outflow-access");
    const { previewRefund } = await import("../../src/server/finance/commands");
    const { digestOutflow } = await import("../../src/lib/finance/digest");
    const { parseOutflow } = await import("../../src/lib/finance/outflow-protocol");
    const f = await attemptFixture(p, db, "hundred");
    const batch = await f.approve(3000, 0);
    const part = await batch.part(0);
    const start = part.start(4);
    const { password } = f.a.f.x.f;
    const login = async (id: number | string, credential = password) => {
      const { email } = await p.findByID({ collection: "staff", id, depth: 0 });
      const { token } = await p.login({
        collection: "staff",
        data: { email, password: credential },
      });
      assert.ok(token);
      return { authorization: "JWT " + token };
    };

    const staff = await login(f.executor);
    const reviewer = await login(f.reviewer);
    const client = await accessFixture(p, db);
    const other = await accessFixture(p, db);
    const customer = { cookie: client.a.f.headers.get("cookie")! };
    const peer = { cookie: other.a.f.headers.get("cookie")! };
    await client.customerGrant("view-funds", 0);
    await client.customerGrant("request-refund", 1);
    const request = {
      ...client.base,
      ...client.fresh,
      action: "request-refund",
      expectedCustomerID: client.expectedCustomerID,
      operationKey: randomUUID(),
    };
    request.basisDigest = await previewRefund(p, client.customer, request);
    const root = "/api/business/finance";
    const portal = "/api/business/customer/finance";

    const receipt = (key: string) => "/receipt?operationKey=" + key;
    type Auth = Record<string, string>;
    const response = async (r: Response, expected: number) => {
      assert.equal(r.status, expected, new URL(r.url).pathname);
      assert.match(r.headers.get("cache-control") ?? "", /no-store/);
      const value = await r.json();
      if (expected !== 200) {
        assert.deepEqual(Object.keys(value), ["error"]);
        assert.doesNotMatch(
          JSON.stringify(value),
          /PRIVATE|SQL|stack|digest|@|reference|HUA_|postgres|operationKey/i,
        );
      }
      return value;
    };
    const get = async (path: string, h: Auth, status = 200) =>
      response(await fetch(acceptanceBase + path, { headers: h }), status);
    const post = async (path: string, input: unknown, h: Auth, status = 200) =>
      response(await acceptancePost(path, input, h), status);

    server = await acceptanceServer();
    await server.restart();
    const lookup = root + receipt(start.operationKey);
    const attempt = lookup + "&view=attempt";
    const intent = (raw: unknown) => ({
      "X-Finance-Intent-Digest": digestOutflow(parseOutflow(raw)),
    });
    const bound = { ...staff, ...intent(start) };
    const count = async () =>
      Number(
        (
          await db.query("SELECT count(*) FROM finance_outflow_attempts WHERE attempt_key=$1", [
            start.attemptKey,
          ])
        ).rows[0].count,
      );
    await post(root, start, {}, 401);
    await post(root, start, { ...staff, origin: "https://other.invalid" }, 403);
    await post(root, { ...start, privateMemo: "PRIVATE" }, staff, 400);
    await post(root, " ".repeat(1000001), staff, 413);
    assert.equal(await count(), 0);
    for (const resource of [root, portal, root + "/receipt", portal + "/receipt"]) {
      const rejected = await fetch(acceptanceBase + resource, { method: "PATCH", headers: staff });
      await response(rejected, 405);
    }
    await get(lookup, { ...staff, origin: "https://other.invalid" }, 403);
    await post(root, start, bound, 400);
    const submitted = await post(portal, request, customer);
    assert.deepEqual(submitted, {
      action: "request-refund",
      operationKey: request.operationKey,
      resultCode: "recorded",
    });
    assert.deepEqual(await post(portal, request, customer), submitted);
    const customerPath = portal + receipt(request.operationKey);
    assert.deepEqual(await get(customerPath, { ...customer, ...intent(request) }), submitted);
    await get(customerPath, peer, 404);
    await get(customerPath + "&view=attempt", customer, 403);
    await get(root + receipt(request.operationKey), staff, 404);
    await post(portal, { ...request, reason: "Changed request" }, customer, 409);
    await post(portal, start, customer, 403);
    await post(root, request, staff, 403);
    await post(root, start, reviewer, 403);
    await post(root, start, { ...staff, "X-Finance-Actor": String(f.reviewer) }, 403);
    await get(lookup, staff, 404);
    await get(root + receipt(randomUUID()), staff, 404);
    await get(attempt + "&view=attempt", staff, 400);
    assert.equal(await count(), 0);
    console.log("PASS strict native actions, customer isolation, no write on rejection");
    const name = (await db.query("SELECT current_database() AS name")).rows[0].name;
    assert.match(name, /^hua_crm_test_[a-f0-9]{32}$/);
    const run = process.env.HUA_FINANCE_STORAGE_RUN_ID!;
    assert.match(run, /^[a-f0-9]{32}$/);
    await db.query(`CREATE FUNCTION http_lost_binding() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN EXECUTE format('ALTER DATABASE %I RESET hua.finance_owner',current_database()); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER http_lost_binding AFTER INSERT ON finance_receipts
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION http_lost_binding()`);
    try {
      const unknown = await acceptancePost(root, start, staff);
      assert.equal(unknown.status, 503);
      assert.deepEqual(await unknown.json(), {
        error: "资金请求未完成",
        outcome: "commit-unknown",
      });
      await get(lookup, bound, 503);
      await post(root, start, staff, 503);
    } finally {
      await db.query(`ALTER DATABASE "${name}" SET hua.finance_owner TO '${run}'`);
      await db.query(
        "DROP TRIGGER http_lost_binding ON finance_receipts; DROP FUNCTION http_lost_binding()",
      );
    }

    assert.equal(await count(), 1);
    await server.restart();
    const saved = await get(lookup, bound);
    assert.deepEqual(saved, {
      protocol: start.protocol,
      action: start.action,
      operationKey: start.operationKey,
      objectID: start.objectID,
      revision: 5,
      resultCode: "recorded",
    });
    assert.deepEqual(await post(root, start, staff), saved);
    const changed = { ...start, attemptKey: randomUUID() };
    await get(lookup, { ...staff, ...intent(changed) }, 409);
    await post(root, changed, staff, 409);
    await post(root, { ...changed, operationKey: randomUUID() }, staff, 409);
    await get(lookup, reviewer, 404);
    await get(attempt, reviewer, 404);
    await get(lookup, { ...staff, "X-Finance-Intent-Digest": "bad" }, 400);
    await get(lookup + "&other=PRIVATE", staff, 400);
    assert.deepEqual(await get(attempt, bound), {
      receipt: saved,
      attemptKey: part.attemptKey,
      status: "processing",
    });
    await get(attempt, staff, 400);
    await get(attempt, { ...staff, ...intent(changed) }, 409);
    const pending = part.unknown(5);
    const acknowledged = await post(root, pending, staff);
    assert.equal(acknowledged.resultCode, "recorded");
    assert.equal(acknowledged.outcome, undefined);
    assert.equal((await get(attempt, bound)).status, "unknown");
    assert.deepEqual(await get(lookup, bound), saved);
    assert.equal(await count(), 1);
    console.log(
      "PASS commit-unknown, restart, receipt and same attempt; channel unknown is committed",
    );
    const actual = await part.evidence(6);
    await db.query(`CREATE FUNCTION http_receipt_stop() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN RAISE EXCEPTION 'PRIVATE fixture receipt unavailable'; END $$;
 CREATE TRIGGER http_receipt_stop BEFORE INSERT ON finance_receipts FOR EACH ROW EXECUTE FUNCTION http_receipt_stop()`);
    try {
      await post(root, actual.record, staff, 503);
    } finally {
      await db.query(
        "DROP TRIGGER http_receipt_stop ON finance_receipts; DROP FUNCTION http_receipt_stop()",
      );
    }
    await get(root + receipt(actual.record.operationKey), staff, 404);
    assert.equal((await get(attempt, bound)).status, "unknown");
    await post(root, actual.record, staff);
    assert.equal((await get(attempt, bound)).status, "recorded");
    await post(root, actual.verify, reviewer);
    assert.equal((await get(attempt, bound)).status, "verified");
    const different = { ...pending, operationKey: start.operationKey };
    await post(root, different, staff, 409);
    const proposalReceipt = await get(root + receipt(batch.proposal.operationKey), staff);
    const replayProposal = await acceptancePost(root, batch.proposal, staff);
    await f.revokeStart();
    const revokedRefund = await acceptancePost(root, different, staff);
    await get(lookup, bound, 404);
    await get(attempt, bound, 404);
    await post(root, start, staff, 404);
    assert.equal(await count(), 1);
    console.log("PASS confirmed outcome, revoked access and single durable attempt");

    const { partnerFixture } = await import("../helpers/finance-commission");
    const { settlementFixture } = await import("../helpers/finance-settlement");
    const order = await attemptFixture(p, db, "commission");
    const partner = await partnerFixture(p, order);
    const signed = partner.request(null, 0, 1000, undefined, undefined, order.a.f.x.f.at(-1));
    const posted = await partner.propose(signed);
    await partner.approve(partner.review(signed, posted.objectID));
    const active = await partner.status();
    assert.equal(active.status, "known");
    const desk = await settlementFixture(p, db, order.a, order.base);
    const settlement = await desk.prepare(
      { id: active.accounts[0].payableID, objectID: posted.objectID, fields: signed },
      3000,
    );
    const issuer = await login(desk.actorID, order.a.f.x.f.password);
    const checker = await login(settlement.approval.expectedActorID, order.a.f.x.f.password);
    await post(root, settlement.approval, checker);
    const runSettlement = await settlement.attempt();
    const begin = runSettlement.start;
    const path = root + receipt(begin.operationKey);
    const search = path + "&view=attempt";
    const who = { ...issuer, ...intent(begin) };
    const lost = await acceptancePost(root, begin, issuer);
    assert.equal(lost.status, 200);
    await lost.body?.cancel();
    await server.restart();
    const first = await get(path, who);
    assert.equal(first.action, "start-outflow");
    assert.deepEqual(await post(root, begin, issuer), first);
    await get(search, checker, 404);
    await post(root, runSettlement.unknown, issuer);
    assert.deepEqual(await get(search, who), {
      receipt: first,
      attemptKey: begin.attemptKey,
      status: "unknown",
    });
    const confirmed = await runSettlement.proof(4);
    const recorded = await post(root, confirmed.record, issuer);
    assert.doesNotMatch(
      JSON.stringify(recorded),
      /reference|evidence|hold|amount|beneficiary|digest|destination|reason|attemptKey/i,
    );
    await post(root, confirmed.verify, checker);
    assert.equal((await get(search, who)).status, "verified");
    assert.equal(
      (
        await db.query(
          "SELECT count(*)::int n FROM finance_outflow_attempts WHERE attempt_key=$1",
          [begin.attemptKey],
        )
      ).rows[0].n,
      1,
    );
    await assert.rejects(
      p.find({ collection: "finance-outflows", depth: 3, overrideAccess: true }),
      /受信事务/,
    );
    const cms = await fetch(acceptanceBase + "/api/finance-outflows?depth=3", { headers: issuer });
    assert.equal(cms.status, 501, "Payload endpoints:false must disable the raw CMS endpoint");
    const cmsText = await cms.text();
    const privateValues = [
      actual.record.reference,
      actual.record.evidence.reference,
      confirmed.record.reference,
      confirmed.record.evidence.reference,
      signed.beneficiaryRef,
      begin.hold.destinationRef,
    ];
    for (const value of privateValues) assert.ok(!cmsText.includes(value));
    const anotherAction = { ...begin, operationKey: settlement.proposal.operationKey };
    await post(root, anotherAction, issuer, 409);
    await desk.revoke();
    const revokedSettlement = await acceptancePost(root, anotherAction, issuer);
    assert.deepEqual(
      [replayProposal.status, revokedRefund.status, revokedSettlement.status],
      [200, 404, 404],
    );
    assert.deepEqual(await response(replayProposal, 200), proposalReceipt);
    await response(revokedRefund, 404);
    await response(revokedSettlement, 404);
    await post(root, { ...batch.proposal, assessment: "PRIVATE" }, staff, 400);
    await post(root, { ...batch.proposal, operationKey: randomUUID() }, staff, 409);
    console.log("PASS signed proposal replay and present access before cross-action conflicts");
    await p.update({
      collection: "staff",
      id: desk.actorID,
      data: { sessions: [] },
      overrideAccess: true,
    });
    await get(search, who, 401);
    await post(root, begin, issuer, 401);
    console.log(
      "PASS settlement after lost response, one start, current session and CMS restrictions",
    );
    await db.query("ALTER TABLE finance_receipts DISABLE TRIGGER finance_append");
    try {
      const damaged = await db.query(
        "UPDATE finance_receipts SET signature=repeat('0',64) WHERE operation_key=$1 AND actor_kind='customer'",
        [request.operationKey],
      );
      assert.equal(damaged.rowCount, 1);
    } finally {
      await db.query("ALTER TABLE finance_receipts ENABLE TRIGGER finance_append");
    }
    await get(customerPath, customer, 503);
    await post(portal, request, customer, 503);
    await get(customerPath, peer, 404);
    await server.close();
    server = undefined;
    const log = await readFile(".local/d4c-next.log", "utf8");
    for (const value of [...privateValues, "PRIVATE", request.reason])
      assert.ok(!log.includes(value), "private input in Next log");
    console.log("PASS damaged signature cannot be replayed, restricted errors and logs");
  } finally {
    await server?.close();
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

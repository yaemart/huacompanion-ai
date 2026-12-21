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
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let server: Awaited<ReturnType<typeof acceptanceServer>> | undefined;
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { allocationFixture } = await import("../helpers/finance-allocate-fixture");
    const { financeCommand } = await import("../../src/server/finance/commands");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { sql } = await import("@payloadcms/db-postgres");
    const a = await allocationFixture(p, db);
    const f = a.f;
    const { caseID, independent, boss, actor, body, headers, x } = f;
    const { password, at } = x.f;
    const login = async (id: number | string) => {
      const { email } = await p.findByID({ collection: "staff", id, depth: 0 });
      const { token } = await p.login({ collection: "staff", data: { email, password } });
      assert.ok(token);
      return { authorization: "JWT " + token };
    };
    const staff = await login(independent.id);
    const owner = await login(actor.id);
    const customer = { cookie: headers.get("cookie")! };
    const root = "/api/business/finance";
    const portal = "/api/business/customer/finance";
    const q = "?caseID=" + caseID;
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
    const snapshot = async () =>
      (
        await db.query(`SELECT
 (SELECT count(*) FROM finance_events) events,(SELECT count(*) FROM finance_receipts) receipts,
 (SELECT count(*) FROM finance_evidence_reads) reads,(SELECT count(*) FROM finance_payments) payments,
 (SELECT coalesce(sum(amount_minor),0) FROM finance_allocations) assigned,
 (SELECT count(*) FROM service_events) service,(SELECT count(*) FROM finance_term_bindings) bindings`)
      ).rows[0];
    const fresh = { protocol: "finance-v1", caseID, expectedCaseRevision: await f.revision() };
    for (const [grantRevision, capability] of ["view-funds", "submit-payment-evidence"].entries()) {
      await financeCommand(p, boss, {
        ...fresh,
        action: "grant-customer",
        expectedActorID: boss.id,
        targetCustomerID: body.expectedCustomerID,
        operationKey: randomUUID(),
        capability,
        grantRevision,
        startsAt: at(-1),
        expiresAt: at(2),
      });
    }
    const cash = await a.pay(200);
    const entries = Array.from({ length: 30 }, () => a.part(0, 0, 1));
    const cmd = await a.command(cash, ...entries);
    const reference = randomUUID();
    const contentDigest = "a".repeat(64);
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_payment_evidence(reference,case_id,customer_id,source,content_digest)
 VALUES(${reference},${caseID},${body.expectedCustomerID},'bank',${contentDigest})`);
    });
    const hint = {
      ...fresh,
      action: "submit-payment-evidence",
      expectedCustomerID: body.expectedCustomerID,
      operationKey: randomUUID(),
      objectID: null,
      expectedRevision: 0,
      amountMinor: 200,
      currency: "CNY",
      occurredAt: at(-1),
      payee: { kind: "company" },
      evidence: { source: "bank", reference, contentDigest },
    };
    server = await acceptanceServer();
    await server.restart();
    const before = await snapshot();
    await get(root + q, {}, 401);
    await get(portal + q, staff, 401);
    await get(root + q, customer, 401);
    await get(root + q, { ...staff, "sec-fetch-site": "cross-site" }, 403);
    await get(portal + q, { ...customer, origin: "https://other.invalid" }, 403);
    const evidenceHeaders = {
      ...staff,
      origin: acceptanceBase,
      "X-Finance-Evidence-Payment": String(cash.objectID),
    };
    await get(root + q, evidenceHeaders, 404);
    await get(root + q, { ...staff, "X-Finance-Evidence-Payment": String(cash.objectID) }, 403);
    const confirm = "/api/business/customer/quote-v3";
    assert.equal((await post(confirm, body, customer)).duplicate, true);
    await post(confirm, { ...body, key: randomUUID() }, customer, 409);
    await post(root, cmd, { ...staff, origin: "https://other.invalid" }, 403);
    await post(root, { ...cmd, expectedActorID: actor.id }, staff, 403);
    await post(portal, { ...hint, expectedCustomerID: body.expectedCustomerID + 1 }, customer, 403);
    await post(root, { ...cmd, entries: [{ ...entries[0], availableMinor: 10 }] }, staff, 400);
    await post(root, { ...cmd, approverID: boss.id }, staff, 400);
    await post(root, { ...cmd, entries: [...entries, a.part(0, 0, 1)] }, staff, 400);
    await post(root, { ...cmd, protocol: "finance-v0" }, staff, 400);
    await post(root, { ...cmd, contract: { secret: "PRIVATE" } }, staff, 400);
    await post(
      portal,
      { ...hint, evidence: { ...hint.evidence, url: "https://other.invalid/PRIVATE" } },
      customer,
      400,
    );
    await post(root, "{", staff, 400);
    await post(root, " ".repeat(1000001), staff, 413);
    await post(root + q, cmd, staff, 400);
    await get(root + q + "&caseID=2", staff, 400);
    await get(root + q + "&evidencePaymentID=" + cash.objectID, staff, 400);
    await get(root + q + "&teamID=1", staff, 400);
    await get(portal + q + "&offset=1", customer, 400);
    await get(root + receipt(cmd.operationKey) + "&reference=PRIVATE", staff, 400);
    await get(root + receipt(cmd.operationKey), staff, 404);
    await post(root + "/receipt", cmd, staff, 405);
    await post(portal + "/receipt", hint, customer, 405);
    assert.deepEqual(await snapshot(), before);
    console.log(
      "PASS FIN01/03 native authentication, same-origin, strict input, limits and zero rejected writes",
    );
    const first = await post(root, cmd, staff);
    assert.deepEqual(first, {
      action: "allocate",
      operationKey: cmd.operationKey,
      objectID: cash.objectID,
      revision: cash.revision + 1,
      resultCode: "recorded",
    });
    assert.deepEqual(await get(root + receipt(cmd.operationKey), staff), first);
    await get(root + receipt(cmd.operationKey), owner, 404);
    await get(portal + receipt(cmd.operationKey), customer, 404);
    const clue = await post(portal, hint, customer);
    assert.deepEqual(clue, {
      action: hint.action,
      operationKey: hint.operationKey,
      resultCode: "recorded",
    });
    assert.deepEqual(await get(portal + receipt(hint.operationKey), customer), clue);
    await get(root + receipt(hint.operationKey), staff, 404);
    const visible = await get(portal + q, customer);
    assert.equal(visible.installments[0].coveredMinor, "30");
    assert.doesNotMatch(
      JSON.stringify(visible),
      /paymentID|reference|payer|merchant|evidence|signature|digest|cost|PRIVATE/i,
    );
    assert.equal((await get(root + q, owner)).payments.length, 0);
    assert.equal((await get(root + q + "&limit=1&offset=0", staff)).installments.length, 1);
    const detail = await get(root + q + "&lineId=" + entries[0].lineId, staff);
    assert.equal(detail.total, 2);
    assert.deepEqual(
      detail.payments.map((payment: { paymentID: number }) => payment.paymentID),
      [cash.objectID],
    );
    await get(root + q + "&limit=101", staff, 400);
    await get(root + q + "&channel=fixture-bank", staff, 400);
    const after = await snapshot();
    const unavailable = {
      ...fresh,
      caseID: f.other,
      expectedCustomerID: body.expectedCustomerID,
      action: "sign-supplement",
      objectID: a.termsID,
      expectedRevision: cmd.termsVersion,
      termsVersion: cmd.termsVersion,
      termsDigest: cmd.termsDigest,
      effectiveFingerprint: cmd.effectiveFingerprint,
      approvalID: 1,
      envelopeDigest: contentDigest,
      operationKey: randomUUID(),
      agree: true,
    };
    await post(portal, unavailable, customer, 404);
    const reused = await acceptancePost(
      portal,
      { ...unavailable, operationKey: hint.operationKey },
      customer,
    );
    const missing = await fetch(acceptanceBase + root + "?caseID=2147483647", { headers: staff });
    const absentLine = await fetch(acceptanceBase + root + q + "&lineId=" + randomUUID(), {
      headers: staff,
    });
    assert.deepEqual([reused.status, missing.status, absentLine.status], [409, 404, 404]);
    await response(reused, 409);
    await response(missing, 404);
    await response(absentLine, 404);
    assert.deepEqual((await get(root + q + "&offset=200", staff)).installments, []);
    assert.deepEqual(await snapshot(), after);
    await server.restart();
    assert.deepEqual(await post(root, cmd, staff), first);
    assert.deepEqual(await get(root + receipt(cmd.operationKey), staff), first);
    assert.deepEqual(await get(portal + receipt(hint.operationKey), customer), clue);
    await post(root, { ...cmd, batchKey: randomUUID() }, staff, 409);
    await post(portal, { ...hint, amountMinor: 201 }, customer, 409);
    assert.deepEqual(await snapshot(), after);
    console.log(
      "PASS FIN08 30 entries, restricted responses, restart, old-key lookup and changed-intent refusal",
    );
    const name = (await db.query("SELECT current_database() AS name")).rows[0].name;
    assert.match(name, /^hua_crm_test_[a-f0-9]{32}$/);
    const run = process.env.HUA_FINANCE_STORAGE_RUN_ID!;
    assert.match(run, /^[a-f0-9]{32}$/);
    await db.query(`ALTER DATABASE "${name}" RESET hua.finance_owner`);
    try {
      await get(root + q, staff, 503);
      await get(portal + q, customer, 503);
      await get(root + receipt(cmd.operationKey), staff, 503);
      await post(root, cmd, staff, 503);
      await post(portal, hint, customer, 503);
      await post("/api/business/customer/quote-v3", body, customer, 503);
      await post("/api/business/quotes-v3", cmd, staff, 503);
      await get("/api/business/customer/delivery/workspace" + q, customer, 503);
      assert.deepEqual(await snapshot(), after);
    } finally {
      await db.query(`ALTER DATABASE "${name}" SET hua.finance_owner TO '${run}'`);
    }
    // At commit only, take away the isolated database's binding so the independent
    // verification fails after the receipt has actually been recorded.
    const retry = {
      ...hint,
      operationKey: randomUUID(),
      evidence: { ...hint.evidence, reference: randomUUID() },
    };
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_payment_evidence(reference,case_id,customer_id,source,content_digest)
 VALUES(${retry.evidence.reference},${caseID},${body.expectedCustomerID},'bank',${contentDigest})`);
    });
    await db.query(`CREATE FUNCTION http_lost_binding() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN EXECUTE format('ALTER DATABASE %I RESET hua.finance_owner',current_database()); RETURN NEW; END $$;
      CREATE CONSTRAINT TRIGGER http_lost_binding AFTER INSERT ON finance_receipts
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION http_lost_binding()`);
    try {
      const unknown = await acceptancePost(portal, retry, customer);
      assert.equal(unknown.status, 503);
      assert.deepEqual(await unknown.json(), {
        error: "资金请求未完成",
        outcome: "commit-unknown",
      });
      await get(portal + receipt(retry.operationKey), customer, 503);
    } finally {
      await db.query(`ALTER DATABASE "${name}" SET hua.finance_owner TO '${run}'`);
      await db.query(
        "DROP TRIGGER http_lost_binding ON finance_receipts; DROP FUNCTION http_lost_binding()",
      );
    }
    const recovered = await get(portal + receipt(retry.operationKey), customer);
    assert.deepEqual(recovered, { ...clue, operationKey: retry.operationKey });
    assert.equal(Number((await snapshot()).receipts), Number(after.receipts) + 1);
    await a.revoke();
    await get(root + receipt(cmd.operationKey), staff, 403);
    await a.grant(Number(independent.id), "read-evidence", 4);
    const head = await fetch(acceptanceBase + root + q, {
      method: "HEAD",
      headers: evidenceHeaders,
    });
    assert.equal(head.status, 405);
    assert.equal(head.headers.get("allow"), "GET, POST");
    assert.equal((await snapshot()).reads, after.reads);
    const inspected = await get(root + q, evidenceHeaders);
    assert.equal(inspected.evidence.paymentID, cash.objectID);
    assert.deepEqual(Object.keys(inspected.evidence).sort(), ["paymentID", "reference"]);
    assert.equal(Number((await snapshot()).reads), Number(after.reads) + 1);
    const { financeTermsFixture } = await import("../helpers/finance-terms-fixture");
    const pending = await financeTermsFixture(p, db);
    const draft = await pending.prepare(0);
    await draft.send();
    const sent = await draft.row();
    const pendingCookie = { cookie: pending.headers.get("cookie")! };
    const oldVersion = {
      ...pending.body,
      quote: draft.quote,
      key: randomUUID(),
      expectedQuoteUpdatedAt: sent.updated_at.toISOString(),
      expectedQuoteFingerprint: sent.contract_fingerprint,
    };
    const unsigned = await snapshot();
    await post(confirm, oldVersion, pendingCookie, 409);
    await get(root + "?caseID=" + pending.caseID, owner, 404);
    assert.deepEqual(await snapshot(), unsigned);
    const approval = (
      await db.query("SELECT envelope FROM finance_term_approvals WHERE terms_id=$1", [
        draft.approval.objectID,
      ])
    ).rows[0];
    const signed = await post(
      confirm,
      {
        ...oldVersion,
        confirmationVersion: 3,
        agree: true,
        jointDigest: draft.approval.jointDigest,
        envelopeDigest: approval.envelope,
      },
      pendingCookie,
    );
    assert.equal(signed.quote, draft.quote);
    console.log(
      "PASS FIN03 old receipt, unsigned quote rejects old protocol and accepts joint signature",
    );
    console.log("PASS FIN08 commit-unknown recovery, authorized evidence audit and HEAD refusal");
    console.log(
      "PASS FIN10 actual owner mismatch rejects staff, customer and legacy routes; withdrawal blocks replay",
    );
  } finally {
    await server?.close();
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

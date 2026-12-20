import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";

await financePreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  assert.equal(
    (await db.query("SELECT to_regclass('public.finance_terms') terms")).rows[0].terms,
    "finance_terms",
    "FIN03 missing immutable payment plan",
  );
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { financeTermsFixture } = await import("../helpers/finance-terms-fixture");
    const { restore, downgradeTerms } = await import("../helpers/finance-storage-fixture");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { readFinanceReceipt } = await import("../../src/server/finance/commands");
    const { confirmQuoteV3 } = await import("../../src/server/customer/quote-v3-confirm");
    const { canOfferCustomerQuote } = await import("../../src/server/customer/quote-v3-references");
    const {
      x,
      principal,
      body,
      caseID,
      admin,
      independent,
      prepare,
      request,
      create,
      lines,
      denied,
      other,
      revoke,
    } = await financeTermsFixture(p, db, true);
    const first = await prepare(0);
    await denied(async () =>
      create({ ...(await request()), paymentPlan: { previousVersion: 0, lines } }),
    );
    const next = await prepare(1);
    await denied(() => first.send());
    await denied(() => next.send(first.approval.jointDigest));
    await next.send();
    const sent = await next.row();
    assert.equal(sent.status, "sent");
    assert.equal(
      await financeStorage(p, true, ({ req }) => canOfferCustomerQuote(p, req, caseID)),
      false,
    );
    assert.equal(sent.contract_fingerprint, next.approval.effectiveFingerprint);
    assert.deepEqual(
      await readFinanceReceipt(
        p,
        { kind: "staff", user: independent },
        first.approval.operationKey,
      ),
      first.result,
    );
    await denied(() =>
      confirmQuoteV3(p, principal, {
        ...body,
        key: randomUUID(),
        quote: next.quote,
        expectedQuoteUpdatedAt: sent.updated_at.toISOString(),
        expectedQuoteFingerprint: sent.contract_fingerprint,
      }),
    );
    assert.equal((await next.row()).status, "sent");
    const expires = new Date(Date.now() + 12000).toISOString();
    const short = await prepare(2, expires);
    const { mock } = await import("node:test");
    const appClock = Date.now();
    assert.ok(appClock < Date.parse(expires));
    await db.query(
      "SELECT pg_sleep(greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())))",
      [expires],
    );
    mock.timers.enable({ apis: ["Date"], now: appClock });
    try {
      await denied(() => short.send());
    } finally {
      mock.timers.reset();
    }
    const last = await prepare(3);
    await revoke();
    await denied(() => last.send(), 403);
    await denied(
      () => readFinanceReceipt(p, { kind: "staff", user: independent }, last.approval.operationKey),
      403,
    );
    const { businessCustomer, businessGrant } =
      await import("../helpers/customer-business-fixture");
    const { readAccessCases } = await import("../../src/server/customer/business-projection");
    const { customerBusinessRead } = await import("../../src/server/business/service");
    const viewer = await businessCustomer(p);
    const legacy = await businessCustomer(p, false);
    await businessGrant(p, admin, viewer.account.id, "service-case", other);
    await businessGrant(p, admin, viewer.account.id, "service-case", other, "confirm-quote");
    await p.create({
      collection: "customer-inquiry-links",
      data: {
        customer: legacy.account.id,
        inquiry: x.f.neighbor.inquiry.id,
        active: true,
        verifiedBy: admin.id,
        verificationReason: "Explicit fictional legacy link",
        verifiedAt: new Date().toISOString(),
        dedupe: randomUUID(),
      },
    });
    const page = await readAccessCases(p, viewer.identity, { page: 1, limit: 25 });
    const history = await customerBusinessRead(p, legacy.identity);
    assert.ok("cases" in history);
    assert.equal(history.cases[0].quotes[0].id, x.f.neighbor.quote.id);
    assert.deepEqual(
      [
        page.docs[0].capabilities.confirmQuote,
        Reflect.get(history.cases[0], "confirmationBlocked"),
      ],
      [false, true],
    );
    await assert.rejects(db.query("UPDATE finance_terms SET plan='{}'"), /owned transaction/);
    await db.query("BEGIN");
    try {
      await assert.rejects(downgradeTerms(db), /Preserve finance terms/);
    } finally {
      await db.query("ROLLBACK");
    }
    await restore(db);
    console.log(
      "PASS FIN03 frozen line, beneficiary, independent approval, prior envelope, legacy refusal, upgrade and restore",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

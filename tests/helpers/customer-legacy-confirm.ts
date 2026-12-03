import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { businessCustomer, businessCase } from "./customer-business-fixture";
import { confirmQuote, customerBusinessRead } from "../../src/server/business/service";
import { confirmFixture } from "./customer-confirm-fixture";
import { legacyFixture } from "./customer-legacy-races";
import { databaseFingerprints } from "./database-fingerprints";
export async function legacyConfirm(p: Payload, admin: Staff) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  for (const fixture of [legacyFixture, confirmFixture])
    for (const patch of ["total_minor = total_minor + 1", "terms = ''", "revision = 0"]) {
      const f = await fixture(p, admin);
      await pool.query(`UPDATE service_quotes SET ${patch} WHERE id = $1`, [f.quote.id]);
      const invalid = await databaseFingerprints(pool);
      await assert.rejects(() => confirmQuote(p, f.customer.identity, f.input), { status: 409 });
      assert.deepEqual(await databaseFingerprints(pool), invalid);
    }
  const a = await businessCustomer(p, false),
    b = await businessCustomer(p, false);
  const f = await businessCase(p, admin);
  const link = await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: a.account.id,
      inquiry: f.inquiry.id,
      active: true,
      verifiedBy: admin.id,
      verifiedAt: new Date().toISOString(),
      verificationReason: "Fictional explicit legacy evidence",
      dedupe: randomUUID(),
    },
  });
  const page = await customerBusinessRead(p, a.identity);
  assert.ok("cases" in page);
  assert.equal(page.cases.find((c) => c.id === f.c.id)?.quotes[0].updatedAt, f.quote.updatedAt);
  const input = {
    action: "confirm" as const,
    quote: f.quote.id,
    key: randomUUID(),
    expectedCustomerID: a.account.id,
    expectedQuoteUpdatedAt: f.quote.updatedAt,
    confirmationTrack: "legacy" as const,
  };
  const before = await databaseFingerprints(pool);
  for (const [customer, raw, status] of [
    [b.identity, { ...input, expectedCustomerID: b.account.id }, 404],
    [a.identity, { ...input, expectedCustomerID: b.account.id }, 403],
    [a.identity, { ...input, expectedQuoteUpdatedAt: new Date(0).toISOString() }, 409],
    [a.identity, { ...input, confirmationTrack: "v1" }, 400],
    [a.identity, { ...input, extra: true }, 400],
    [{ id: a.account.id }, input, 401],
  ] as const) {
    await assert.rejects(
      () => confirmQuote(p, customer, raw as Parameters<typeof confirmQuote>[2]),
      { status },
    );
    assert.deepEqual(await databaseFingerprints(pool), before);
  }
  for (const quote of [f.quote.id, 2147483647])
    await assert.rejects(
      () => confirmQuote(p, b.identity, { ...input, quote, expectedCustomerID: b.account.id }),
      { status: 404, message: "报价不可用" },
    );
  const result = await confirmQuote(p, a.identity, input);
  assert.deepEqual(result, { case: f.c.id, quote: f.quote.id });
  const committed = await databaseFingerprints(pool);
  assert.deepEqual(await confirmQuote(p, a.identity, input), { ...result, duplicate: true });
  assert.deepEqual(await databaseFingerprints(pool), committed);
  // Existing receipts replay their immutable confirmation even if later data becomes unreadable.
  await pool.query(
    "UPDATE service_quotes SET terms = '', total_minor = total_minor + 1 WHERE id = $1",
    [f.quote.id],
  );
  const historical = await databaseFingerprints(pool);
  assert.deepEqual(await confirmQuote(p, a.identity, input), { ...result, duplicate: true });
  assert.deepEqual(await databaseFingerprints(pool), historical);
  await assert.rejects(
    () =>
      confirmQuote(p, a.identity, { ...input, expectedQuoteUpdatedAt: new Date(0).toISOString() }),
    { status: 409 },
  );
  assert.deepEqual(await databaseFingerprints(pool), historical);
  await p.update({ collection: "customer-inquiry-links", id: link.id, data: { active: false } });
  const revoked = await databaseFingerprints(pool);
  await assert.rejects(() => confirmQuote(p, a.identity, input), { status: 404 });
  assert.deepEqual(await databaseFingerprints(pool), revoked);
  console.log(
    "PASS D3b2c legacy real version/strict confirmation/exact receipt replay/current link and zero-write refusals",
  );
}

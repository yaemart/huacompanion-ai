import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { confirmFixture } from "./customer-confirm-fixture";
import { businessCustomer, businessCase } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { confirmAccessQuote } from "../../src/server/customer/business-confirm";
import { confirmQuote } from "../../src/server/business/service";
import { previewCustomerCutover } from "../../src/server/customer/access-preview";
import { executeCutoverWithinTransaction } from "../../src/server/customer/access-cutover";
import { accessTransaction } from "../../src/server/customer/access-transaction";
export async function confirmReview(
  p: Payload,
  admin: Staff,
  actor: { id: number; headers: Headers },
) {
  const failures: unknown[] = [];
  const check = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      console.log(`PASS B3b review: ${name}`);
    } catch (error) {
      failures.push(error);
      console.log(`FAIL B3b review: ${name}: ${String(error)}`);
    }
  };
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const link = async (customer: number, inquiry: number) =>
    p.create({
      collection: "customer-inquiry-links",
      data: {
        customer,
        inquiry,
        active: true,
        verificationReason: "Fictional verified legacy relationship",
        verifiedBy: admin.id,
        verifiedAt: new Date().toISOString(),
        dedupe: randomUUID(),
      },
    });
  const mixed = "aBcDeF12-3456-4AbC-8Def-123456789aBc";
  const legacy = async (twoHistory = false) => {
    const customer = await businessCustomer(p, false),
      a = await businessCase(p, admin),
      b = await businessCase(p, admin);
    await link(customer.account.id, a.inquiry.id);
    await link(customer.account.id, b.inquiry.id);
    await confirmQuote(p, customer.identity, { quote: a.quote.id, key: mixed });
    if (twoHistory)
      await confirmQuote(p, customer.identity, { quote: b.quote.id, key: mixed.toUpperCase() });
    const preview = await previewCustomerCutover(p, actor, customer.account.id);
    await accessTransaction(p, "cutover", (req) =>
      executeCutoverWithinTransaction(
        p,
        actor,
        {
          action: "apply-cutover",
          operationKey: randomUUID(),
          expectedActorID: admin.id,
          customerID: customer.account.id,
          baselineDigest: preview.baselineDigest,
          reason: "Fictional explicit legacy cutover",
          confirmations: [a, b].map((f) => ({
            caseID: f.c.id,
            evidence: "Fictional explicit confirmation evidence",
          })),
        },
        req,
      ),
    );
    return { customer, a, b };
  };
  await check(
    "frozen v1 body cannot execute after switching to eligible legacy customer",
    async () => {
      const f = await confirmFixture(p, admin),
        other = await businessCustomer(p, false);
      await link(other.account.id, f.inquiry.id);
      const before = await databaseFingerprints(pool);
      await assert.rejects(() => confirmQuote(p, other.identity, f.input), { status: 403 });
      assert.deepEqual(await databaseFingerprints(pool), before);
    },
  );
  await check("strict-only fields never downgrade even for the same legacy identity", async () => {
    const f = await confirmFixture(p, admin),
      other = await businessCustomer(p, false);
    await link(other.account.id, f.inquiry.id);
    const before = await databaseFingerprints(pool);
    await assert.rejects(
      () => confirmQuote(p, other.identity, { ...f.input, expectedCustomerID: other.account.id }),
      { status: 404 },
    );
    const partial = { quote: f.quote.id, key: randomUUID(), expectedCustomerID: other.account.id };
    await assert.rejects(() => confirmQuote(p, other.identity, partial), { status: 400 });
    assert.deepEqual(await databaseFingerprints(pool), before);
  });
  await check(
    "old mixed UUID first restores through lowercase and creates no second event",
    async () => {
      const f = await legacy(),
        q = await p.findByID({ collection: "service-quotes", id: f.a.quote.id, depth: 0 });
      const result = await confirmAccessQuote(p, f.customer.identity, {
        action: "confirm",
        quote: q.id,
        key: mixed.toLowerCase(),
        expectedCustomerID: f.customer.account.id,
        expectedQuoteUpdatedAt: q.updatedAt,
      });
      assert.deepEqual(result, { case: f.a.c.id, quote: q.id, duplicate: true });
      assert.equal(
        (
          await p.count({
            collection: "service-events",
            where: { customer: { equals: f.customer.account.id } },
          })
        ).totalDocs,
        1,
      );
    },
  );
  await check("old mixed UUID cannot be consumed by a different still-sent quote", async () => {
    const f = await legacy(),
      before = await databaseFingerprints(pool);
    await assert.rejects(
      () =>
        confirmAccessQuote(p, f.customer.identity, {
          action: "confirm",
          quote: f.b.quote.id,
          key: mixed.toLowerCase(),
          expectedCustomerID: f.customer.account.id,
          expectedQuoteUpdatedAt: f.b.quote.updatedAt,
        }),
      { status: 409 },
    );
    assert.deepEqual(await databaseFingerprints(pool), before);
  });
  await check(
    "two historical UUID spellings are ambiguous even when one spelling matches exactly",
    async () => {
      const f = await legacy(true),
        q = await p.findByID({ collection: "service-quotes", id: f.a.quote.id, depth: 0 }),
        before = await databaseFingerprints(pool);
      await assert.rejects(
        () =>
          confirmAccessQuote(p, f.customer.identity, {
            action: "confirm",
            quote: q.id,
            key: mixed,
            expectedCustomerID: f.customer.account.id,
            expectedQuoteUpdatedAt: q.updatedAt,
          }),
        { status: 409 },
      );
      assert.deepEqual(await databaseFingerprints(pool), before);
    },
  );
  await check(
    "draft and unsent quotes have the same404 and message as nonexistent quote",
    async () => {
      const f = await confirmFixture(p, admin);
      const capture = async (quote: number) => {
        try {
          await confirmAccessQuote(p, f.customer.identity, {
            ...f.input,
            quote,
            expectedQuoteUpdatedAt: new Date(0).toISOString(),
          });
          return { status: 200, message: "accepted" };
        } catch (error) {
          assert.ok(error instanceof Error && "status" in error);
          return { status: error.status, message: error.message };
        }
      };
      const absent = await capture(f.quote.id + 1000000);
      assert.equal(absent.status, 404);
      for (const data of [
        { status: "draft" as const },
        { status: "sent" as const, sentAt: null },
      ]) {
        await p.update({ collection: "service-quotes", id: f.quote.id, data });
        const before = await databaseFingerprints(pool);
        assert.deepEqual(await capture(f.quote.id), absent);
        assert.deepEqual(await databaseFingerprints(pool), before);
      }
    },
  );
  if (failures.length) throw new AggregateError(failures, "B3b review regressions");
}

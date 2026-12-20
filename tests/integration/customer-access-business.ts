import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import {
  businessCustomer,
  businessCase,
  businessGrant,
} from "../helpers/customer-business-fixture";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const { readAccessCases, readAccessQuotes } =
    await import("../../src/server/customer/business-projection");
  const { customerBusinessRead, confirmQuote } = await import("../../src/server/business/service");
  const { customerOwnsInquiry, customerLinkedInquiries } =
    await import("../../src/server/customer/service");
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional admin",
      email: `${randomUUID()}@example.invalid`,
      password: randomUUID(),
      role: "admin",
      active: true,
    },
  });
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  const customer = await businessCustomer(p),
    other = await businessCustomer(p);
  const f = await businessCase(p, admin, 101),
    hidden = await businessCase(p, admin);
  const pool = (p.db as unknown as PostgresAdapter).pool;
  await businessGrant(p, admin, customer.account.id, "inquiry", f.inquiry.id);
  const before = await databaseFingerprints(pool);
  assert.equal((await readAccessCases(p, customer.identity, { page: 1, limit: 100 })).totalDocs, 0);
  assert.deepEqual(await databaseFingerprints(pool), before);
  await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
  await businessGrant(p, admin, other.account.id, "service-case", f.c.id);
  await businessGrant(p, admin, other.account.id, "service-case", f.c.id, "confirm-quote");
  const page = await readAccessCases(p, customer.identity, { page: 1, limit: 25 });
  assert.equal(page.totalDocs, 1);
  assert.equal(page.docs[0].scheduledAt, null);
  assert.equal(page.docs[0].publicArrangement, "");
  assert.deepEqual(page.docs[0].capabilities, { view: true, confirmQuote: false });
  assert.equal(
    (await readAccessCases(p, other.identity, { page: 1, limit: 25 })).docs[0].capabilities
      .confirmQuote,
    true,
  );
  assert.deepEqual(
    Object.keys(page.docs[0]).sort(),
    [
      "id",
      "inquiryReference",
      "title",
      "stage",
      "revision",
      "customerSummary",
      "scheduledAt",
      "publicArrangement",
      "latestQuote",
      "capabilities",
    ].sort(),
  );
  assert.equal(page.docs[0].inquiryReference, f.inquiry.reference);
  const q1 = await readAccessQuotes(p, customer.identity, f.c.id, { page: 1, limit: 100 }),
    q2 = await readAccessQuotes(p, customer.identity, f.c.id, { page: 2, limit: 100 });
  assert.equal(q1.totalDocs, 101);
  assert.equal(q1.hasMore, true);
  assert.equal(q2.docs.length, 1);
  assert.deepEqual(
    [...q1.docs, ...q2.docs].map((q) => q.id),
    f.quotes.map((q) => q.id),
  );
  assert.ok(
    q1.docs.every(
      (q) =>
        typeof q.updatedAt === "string" &&
        !("internalCostMinor" in q) &&
        !("createdBy" in q) &&
        !("confirmedBy" in q),
    ),
  );
  await assert.rejects(
    () => readAccessQuotes(p, customer.identity, hidden.c.id, { page: 1, limit: 25 }),
    { status: 404 },
  );
  await assert.rejects(
    () => readAccessCases(p, { id: customer.account.id }, { page: 1, limit: 25 }),
    { status: 401 },
  );
  await assert.rejects(() => customerOwnsInquiry(p, other.identity, f.inquiry.id), { status: 404 });
  assert.deepEqual(await customerLinkedInquiries(p, other.identity), []);
  assert.equal(
    ((await customerBusinessRead(p, customer.identity)) as { totalDocs: number }).totalDocs,
    1,
  );
  await assert.rejects(
    () => confirmQuote(p, other.identity, { quote: f.quote.id, key: randomUUID() }),
    { status: 400 },
  );
  const { mixedOrders, draftHandoff } = await import("../helpers/shanghai-mixed-orders");
  await mixedOrders(p, admin);
  await draftHandoff(p);
  await (await import("../helpers/customer-business-review")).businessReviewCases(p, admin);
  await (await import("../helpers/customer-business-reads")).businessReadCases(p, admin);
  await (await import("../helpers/customer-business-races")).businessReadRaces(p, admin);
  console.log(
    "PASS B3a business: explicit case scope, separate capabilities, quote pagination, safe projection and session",
  );
} finally {
  await p.destroy();
}
process.exit(0);

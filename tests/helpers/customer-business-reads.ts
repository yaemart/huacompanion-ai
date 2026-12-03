import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { businessCustomer, businessCase, businessGrant } from "./customer-business-fixture";
import { readAccessCases, readAccessQuotes } from "../../src/server/customer/business-projection";
import { customerBusinessRead } from "../../src/server/business/service";
import { customerOwnsInquiry, customerLinkedInquiries } from "../../src/server/customer/service";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { databaseFingerprints } from "./database-fingerprints";
import { publicQuote } from "../../src/lib/business";
export async function businessReadCases(p: Payload, admin: Staff) {
  const customer = await businessCustomer(p);
  const ids: number[] = [];
  for (let i = 0; i < 102; i++) {
    const f = await businessCase(p, admin);
    const g = await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
    if (i === 50)
      await p.update({
        collection: "customer-grant-sources",
        id: g.source.id,
        context: { customerAccessWriteToken },
        data: {
          revokedAt: new Date().toISOString(),
          revokedBy: admin.id,
          revocationReason: "Fictional revoked source",
        },
      });
    else ids.push(f.c.id);
  }
  const pool = (p.db as unknown as PostgresAdapter).pool,
    before = await databaseFingerprints(pool);
  const first = await readAccessCases(p, customer.identity, { page: 1, limit: 100 });
  const last = await readAccessCases(p, customer.identity, { page: 2, limit: 100 });
  assert.equal(first.totalDocs, 101);
  assert.equal(first.hasMore, true);
  assert.equal(last.hasMore, false);
  assert.deepEqual(
    [...first.docs, ...last.docs].map((c) => c.id),
    ids,
  );
  assert.equal(
    (await readAccessCases(p, customer.identity, { page: 3, limit: 100 })).docs.length,
    0,
  );
  assert.deepEqual(await databaseFingerprints(pool), before);
  const capped = new Proxy(p, {
    get(target, key) {
      if (key !== "find") return Reflect.get(target, key);
      return (args: Parameters<Payload["find"]>[0]) => target.find({ ...args, limit: 1 });
    },
  });
  assert.deepEqual(
    (await readAccessCases(capped, customer.identity, { page: 1, limit: 100 })).docs.map(
      (c) => c.id,
    ),
    ids.slice(0, 100),
  );
  const failed = new Proxy(p, {
    get(target, key) {
      if (key !== "find") return Reflect.get(target, key);
      return (args: Parameters<Payload["find"]>[0]) => {
        if (args.collection === "service-cases") throw Error("Fictional database read failure");
        return target.find(args);
      };
    },
  });
  await assert.rejects(() => readAccessCases(failed, customer.identity, { page: 1, limit: 25 }), {
    status: 503,
  });
  for (const query of [
    "resource=other",
    "resource=cases&resource=quotes",
    "unknown=1",
    "caseID=1",
    "limit=101",
    "page=0",
    "resource=quotes",
    "resource=quotes&caseID=1e0",
  ]) {
    await assert.rejects(
      () => customerBusinessRead(p, customer.identity, new URLSearchParams(query)),
      { status: 400 },
    );
  }
  const f = await businessCase(p, admin),
    legacy = await businessCustomer(p, false);
  await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: legacy.account.id,
      inquiry: f.inquiry.id,
      active: true,
      verificationReason: "Fictional legacy evidence",
      verifiedBy: admin.id,
      verifiedAt: new Date().toISOString(),
      dedupe: randomUUID(),
    },
  });
  const legacyView = await customerBusinessRead(p, legacy.identity);
  assert.deepEqual(legacyView, {
    cases: [
      {
        id: f.c.id,
        inquiry: f.inquiry.id,
        reference: f.inquiry.reference,
        title: f.c.title,
        stage: f.c.stage,
        revision: f.c.revision,
        customerSummary: f.c.customerSummary,
        scheduledAt: null,
        publicArrangement: "",
        latestQuote: f.quote.id,
        quotes: [{ ...publicQuote(f.quote), updatedAt: f.quote.updatedAt }],
      },
    ],
  });
  await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: customer.account.id,
      inquiry: f.inquiry.id,
      active: true,
      verificationReason: "Fictional stale legacy evidence",
      verifiedBy: admin.id,
      verifiedAt: new Date().toISOString(),
      dedupe: randomUUID(),
    },
  });
  await assert.rejects(() => customerOwnsInquiry(p, customer.identity, f.inquiry.id), {
    status: 404,
  });
  assert.deepEqual(await customerLinkedInquiries(p, customer.identity), []);
  const view = await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
  await p.update({ collection: "service-quotes", id: f.quote.id, data: { status: "draft" } });
  assert.equal(
    (await readAccessQuotes(p, customer.identity, f.c.id, { page: 1, limit: 25 })).totalDocs,
    0,
  );
  await p.update({
    collection: "service-quotes",
    id: f.quote.id,
    data: { status: "sent", sentAt: null },
  });
  assert.equal(
    (await readAccessQuotes(p, customer.identity, f.c.id, { page: 1, limit: 25 })).totalDocs,
    0,
  );
  await p.update({ collection: "service-cases", id: f.c.id, data: { resourceConfirmed: true } });
  assert.equal(
    (await readAccessCases(p, customer.identity, { page: 2, limit: 100 })).docs.at(-1)
      ?.publicArrangement,
    "Hidden until approved",
  );
  await p.update({
    collection: "customer-grant-sources",
    id: view.source.id,
    context: { customerAccessWriteToken },
    data: {
      revokedAt: new Date().toISOString(),
      revokedBy: admin.id,
      revocationReason: "Fictional revoked case view",
    },
  });
  await assert.rejects(
    () => readAccessQuotes(p, customer.identity, f.c.id, { page: 1, limit: 25 }),
    { status: 404 },
  );
  console.log(
    "PASS B3a reads: real101case/quote pages, filtered totals, adapter caps, error503, strict queries, unchanged legacy and no legacy union",
  );
}

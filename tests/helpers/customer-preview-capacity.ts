import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Staff, ServiceCase } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import { previewCustomerCutover } from "../../src/server/customer/access-preview";
import { databaseFingerprints } from "./database-fingerprints";

export async function testPreviewCapacity(
  p: Payload,
  admin: Staff,
  actor: StaffAccessActor,
  customerID: number,
  inquiryID: number,
  caseID: number,
): Promise<void> {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const old = (
    await p.find({
      collection: "customer-inquiry-links",
      where: { customer: { equals: customerID } },
      pagination: false,
    })
  ).docs;
  await p.delete({ collection: "customer-inquiry-links", id: old[1].id });
  for (let i = 0; i < 99; i++) {
    const inquiry = await p.create({
      collection: "inquiries",
      req: { user: { ...admin, collection: "staff" } },
      data: {
        reference: randomUUID(),
        requestKey: randomUUID(),
        contentHash: randomUUID(),
        name: "Fictional capacity",
        email: "capacity@example.invalid",
        categories: ["business"],
        city: "Shanghai",
        status: "new",
      },
    });
    await p.create({
      collection: "service-cases",
      data: { inquiry: inquiry.id, title: "Fictional capacity", stage: "received", revision: 1 },
    });
    await p.create({
      collection: "customer-inquiry-links",
      data: {
        customer: customerID,
        inquiry: inquiry.id,
        verifiedBy: admin.id,
        verificationReason: "Fictional capacity evidence",
        verifiedAt: new Date().toISOString(),
        active: true,
        dedupe: randomUUID(),
      },
    });
  }
  const pages: number[] = [];
  let syntheticCases: ServiceCase[] | undefined;
  const adapter = new Proxy(p, {
    get(target, key) {
      if (key === "find")
        return (async (args: Parameters<Payload["find"]>[0]) => {
          if (args.collection === "service-cases" && syntheticCases) {
            const page = args.page ?? 1;
            const limit = 17;
            const docs = syntheticCases.slice((page - 1) * limit, page * limit);
            return {
              docs,
              hasNextPage: page * limit < syntheticCases.length,
              nextPage: page + 1,
              totalDocs: syntheticCases.length,
              limit,
              page,
            };
          }
          if (args.collection === "customer-inquiry-links") {
            pages.push(args.page ?? 1);
            return p.find({ ...args, limit: 17 });
          }
          assert.notEqual(args.collection, "support-messages");
          return p.find(args);
        }) as Payload["find"];
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const before = await databaseFingerprints(pool);
  const atLimit = await previewCustomerCutover(adapter, actor, customerID);
  assert.equal(atLimit.links.length, 100);
  assert.equal(atLimit.cases.length, 100);
  assert.deepEqual(atLimit.blocked, []);
  assert.ok(pages.includes(6), "must follow real PG pagination capped below requested limit");
  assert.deepEqual(await databaseFingerprints(pool), before);
  const extra = await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: customerID,
      inquiry: inquiryID,
      verifiedBy: admin.id,
      verificationReason: "Fictional overflow evidence",
      verifiedAt: new Date().toISOString(),
      active: true,
      dedupe: randomUUID(),
    },
  });
  const overflowBefore = await databaseFingerprints(pool);
  const overflow = await previewCustomerCutover(adapter, actor, customerID);
  assert.ok(overflow.blocked.some((b) => b.code === "capacity"));
  assert.deepEqual(overflow.links, []);
  assert.deepEqual(overflow.cases, []);
  assert.deepEqual(await databaseFingerprints(pool), overflowBefore);
  await p.delete({ collection: "customer-inquiry-links", id: extra.id });
  // SQL enforces one case per inquiry: these are explicitly synthetic defensive read-response fixtures.
  const original = await p.findByID({ collection: "service-cases", id: caseID, depth: 0 });
  for (const count of [200, 201]) {
    syntheticCases = Array.from({ length: count }, (_, i) => ({ ...original, id: 1000000 + i }));
    const baseline = await databaseFingerprints(pool);
    const result = await previewCustomerCutover(adapter, actor, customerID);
    if (count === 200) {
      assert.equal(result.cases.length, 200);
      assert.equal(result.reviewCases.length, 200);
      assert.deepEqual(result.blocked, []);
    } else {
      assert.ok(result.blocked.some((b) => b.code === "capacity"));
      assert.deepEqual(result.cases, []);
      assert.deepEqual(result.links, []);
    }
    assert.deepEqual(await databaseFingerprints(pool), baseline);
  }
  console.log(
    "PASS preview capacity: real PG 100/101 links, 100 cases; explicit response fixtures 200/201 cases, capped pagination, no truncation or writes",
  );
}

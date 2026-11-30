import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { APIError, type Payload } from "payload";
import type { Staff } from "../../payload-types";
import { failure } from "../../src/server/content/auth";
import * as projection from "../../src/server/customer/business-projection";
import { customerBusinessRead, confirmQuote } from "../../src/server/business/service";
import { businessCustomer, businessCase, businessGrant } from "./customer-business-fixture";
export async function businessReviewCases(p: Payload, admin: Staff) {
  const failures: unknown[] = [];
  const check = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      console.log(`PASS B3a review: ${name}`);
    } catch (error) {
      failures.push(error);
      console.log(`FAIL B3a review: ${name}: ${String(error)}`);
    }
  };
  const customer = await businessCustomer(p),
    f = await businessCase(p, admin, 3),
    other = await businessCase(p, admin),
    third = await businessCase(p, admin);
  for (const item of [f, other, third])
    await businessGrant(p, admin, customer.account.id, "service-case", item.c.id);
  await check("latestQuote excludes draft, unsent and cross-case quote IDs", async () => {
    for (const data of [{ status: "draft" as const }, { status: "sent" as const, sentAt: null }]) {
      await p.update({ collection: "service-quotes", id: f.quote.id, data });
      assert.equal(
        (await projection.readAccessCases(p, customer.identity, { page: 1, limit: 1 })).docs[0]
          .latestQuote,
        null,
      );
    }
    await p.update({
      collection: "service-cases",
      id: f.c.id,
      data: { latestQuote: other.quote.id },
    });
    assert.equal(
      (await projection.readAccessCases(p, customer.identity, { page: 1, limit: 1 })).docs[0]
        .latestQuote,
      null,
    );
  });
  await p.update({
    collection: "service-quotes",
    id: f.quote.id,
    data: { status: "sent", sentAt: new Date().toISOString() },
  });
  await p.update({ collection: "service-cases", id: f.c.id, data: { latestQuote: f.quote.id } });
  await check("dependency APIError is generic503 without internal message", async () => {
    const failed = new Proxy(p, {
      get(target, key) {
        if (key !== "find") return Reflect.get(target, key);
        return (args: Parameters<Payload["find"]>[0]) => {
          if (args.collection === "service-cases")
            throw new APIError("INTERNAL_DIAGNOSTIC_CANARY", 500);
          return target.find(args);
        };
      },
    });
    const response = failure(
      projection.customerBusinessError(new APIError("INTERNAL_DIAGNOSTIC_CANARY", 500)),
    );
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal((await response.text()).includes("CANARY"), false);
    await assert.rejects(
      () => projection.readAccessCases(failed, customer.identity, { page: 1, limit: 1 }),
      (e) =>
        e instanceof Error && "status" in e && e.status === 503 && !e.message.includes("CANARY"),
    );
  });
  await check("small and empty case pages project no outside inquiry details", async () => {
    const details: number[] = [];
    const traced = new Proxy(p, {
      get(target, key) {
        if (key !== "findByID") return Reflect.get(target, key);
        return (args: Parameters<Payload["findByID"]>[0]) => {
          if (args.collection === "inquiries") details.push(Number(args.id));
          return target.findByID(args);
        };
      },
    });
    const result = await projection.readAccessCases(traced, customer.identity, {
      page: 1,
      limit: 1,
    });
    assert.equal(result.totalDocs, 3);
    assert.deepEqual(details, [f.inquiry.id]);
    details.length = 0;
    assert.equal(
      (await projection.readAccessCases(traced, customer.identity, { page: 10, limit: 1 })).docs
        .length,
      0,
    );
    assert.deepEqual(details, []);
  });
  await check("small and empty quote pages load only selected quote bodies", async () => {
    const bodies: number[] = [];
    const traced = new Proxy(p, {
      get(target, key) {
        if (key !== "find") return Reflect.get(target, key);
        return async (args: Parameters<Payload["find"]>[0]) => {
          const rows = await target.find(args);
          if (args.collection === "service-quotes" && !args.select)
            bodies.push(...rows.docs.map((d) => d.id));
          return rows;
        };
      },
    });
    const result = await projection.readAccessQuotes(traced, customer.identity, f.c.id, {
      page: 1,
      limit: 1,
    });
    assert.equal(result.totalDocs, 3);
    assert.deepEqual(bodies, [f.quotes[0].id]);
    bodies.length = 0;
    assert.equal(
      (await projection.readAccessQuotes(traced, customer.identity, f.c.id, { page: 10, limit: 1 }))
        .docs.length,
      0,
    );
    assert.deepEqual(bodies, []);
  });
  const legacy = await businessCustomer(p, false);
  await check("legacy invalid confirmation and unsafe caseID remain400", async () => {
    await assert.rejects(() => confirmQuote(p, legacy.identity, { key: randomUUID() }), {
      status: 400,
    });
  });
  await check("legacy unsafe numeric caseID is rejected400", async () => {
    await assert.rejects(
      () =>
        customerBusinessRead(
          p,
          legacy.identity,
          new URLSearchParams("resource=quotes&caseID=999999999999999999999999"),
        ),
      { status: 400 },
    );
  });
  if (failures.length) throw new AggregateError(failures, "B3a review regressions");
}

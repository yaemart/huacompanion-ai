import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { businessRead, customerBusinessRead } from "../../src/server/business/service";
import { readQuoteV3Private } from "../../src/server/business/quote-v3-projection";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { readAccessQuotes, readAccessCases } from "../../src/server/customer/business-projection";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { businessCustomer, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteProjectionMatrix(p: Payload, db: pg.Client) {
  const failures: unknown[] = [];
  async function check(name: string, run: () => Promise<void>) {
    try {
      await run();
      console.log("PASS B10 " + name);
    } catch (error) {
      failures.push(error);
      console.error("FAIL B10 " + name, error);
    }
  }
  await check("legacy-authorized customer also receives complete format3 history", async () => {
    const x = await quoteLifecycleFixture(p, false);
    await quoteV3Action(p, x.f.actor, await x.send());
    const customer = await businessCustomer(p, false);
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
    await p.create({
      collection: "customer-inquiry-links",
      data: {
        customer: customer.account.id,
        inquiry: x.f.own.inquiry.id,
        active: true,
        verificationReason: "Explicit fictional legacy association",
        verifiedBy: x.f.admin.id,
        verifiedAt: new Date().toISOString(),
        dedupe: randomUUID(),
      },
    });
    const before = await databaseFingerprints(db);
    const view = await customerBusinessRead(p, customer.identity);
    assert.ok(view && "cases" in view);
    const c = view.cases.find((c) => c.id === x.saved.case);
    assert.ok(c);
    const q = c.quotes.find((q) => q.id === x.quote.id);
    assert.ok(q, "published3 must not disappear from legacy-authorized history");
    assert.equal(q.lineFormat, 3);
    assert.deepEqual(q.lines, x.quote.lines);
    assert.deepEqual(await databaseFingerprints(db), before);
  });
  await check(
    "unpublished draft and never-sent withdrawal stay outside customer counts and latest",
    async () => {
      const x = await quoteLifecycleFixture(p, false);
      const customer = await businessCustomer(p);
      await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
      await businessGrant(p, x.f.admin, customer.account.id, "service-case", x.saved.case, "view");
      for (const withdrawn of [false, true]) {
        if (withdrawn) await quoteV3Action(p, x.f.actor, await x.withdraw());
        const before = await databaseFingerprints(db);
        const page = await readAccessQuotes(p, customer.identity, x.saved.case, {
          page: 1,
          limit: 1,
        });
        assert.equal(page.totalDocs, 1);
        assert.equal(page.docs[0].id, x.f.own.quote.id);
        assert.equal(
          (await readAccessCases(p, customer.identity, { page: 1, limit: 25 })).docs[0].latestQuote,
          x.f.own.quote.id,
        );
        assert.deepEqual(await databaseFingerprints(db), before);
      }
    },
  );
  await check(
    "bad format3 contract makes the entire authorized staff/customer read503 without partial fee",
    async () => {
      const x = await quoteLifecycleFixture(p, false);
      await quoteV3Action(p, x.f.actor, await x.send());
      const customer = await businessCustomer(p);
      await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
      await businessGrant(p, x.f.admin, customer.account.id, "service-case", x.saved.case, "view");
      const find = p.db.find.bind(p.db);
      p.db.find = (async (args: Parameters<typeof find>[0]) => {
        const result = await find(args);
        if (args.collection !== "service-quotes") return result;
        return {
          ...result,
          docs: result.docs.map((row) =>
            Reflect.get(row as object, "lineFormat") === 3 ? { ...row, lines: [] } : row,
          ),
        };
      }) as typeof find;
      const before = await databaseFingerprints(db);
      try {
        await assert.rejects(() => businessRead(p, x.f.actor, x.saved.case), { status: 503 });
        await assert.rejects(
          () => readAccessQuotes(p, customer.identity, x.saved.case, { page: 1, limit: 25 }),
          { status: 503 },
        );
        await assert.rejects(
          () => readAccessQuotes(p, customer.identity, x.saved.case, { page: 1, limit: 1 }),
          { status: 503 },
          "a bad published3 outside this page must not contribute to a normal total",
        );
      } finally {
        p.db.find = find;
      }
      assert.deepEqual(await databaseFingerprints(db), before);
    },
  );
  await check("private entry rejects malformed wire400 before any private work", async () => {
    const x = await quoteLifecycleFixture(p, false);
    const body = {
      expectedActorID: x.f.manager.id,
      caseID: x.saved.case,
      expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: x.saved.case }))
        .revision,
      quote: x.quote.id,
    };
    const before = await databaseFingerprints(db);
    for (const bad of [
      { ...body, unknown: "PRIVATE_EXTRA" },
      { ...body, quote: "1" },
      { ...body, expectedCaseRevision: 0 },
    ])
      await assert.rejects(() => readQuoteV3Private(p, x.manager, bad), { status: 400 });
    assert.deepEqual(await databaseFingerprints(db), before);
  });
  await check(
    "private entry denies operator403, forged actor401, stale case409 and foreign quote404",
    async () => {
      const x = await quoteLifecycleFixture(p, false);
      const other = await quoteLifecycleFixture(p, false);
      const body = {
        expectedActorID: x.f.manager.id,
        caseID: x.saved.case,
        expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: x.saved.case }))
          .revision,
        quote: x.quote.id,
      };
      const before = await databaseFingerprints(db);
      const failures: unknown[] = [];
      for (const [actor, query, status] of [
        [x.f.actor, { ...body, expectedActorID: x.f.operator.id }, 403],
        [{ ...x.manager }, body, 401],
        [x.manager, { ...body, expectedCaseRevision: body.expectedCaseRevision - 1 }, 409],
        [x.manager, { ...body, quote: other.quote.id }, 404],
        [x.manager, { ...body, quote: x.f.own.quote.id }, 404],
      ] as const) {
        try {
          await assert.rejects(() => readQuoteV3Private(p, actor, query), { status });
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length) throw new AggregateError(failures, "private authorization cases");
      assert.deepEqual(await databaseFingerprints(db), before);
    },
  );
  await check(
    "format3 staff history is bounded in SQL and refuses excess events instead of truncating",
    async () => {
      const x = await quoteLifecycleFixture(p, false);
      await db.query(
        `INSERT INTO service_events(service_case_id,dedupe,action,detail,created_at,updated_at)
      SELECT $1,$2||n::text,'note','{}'::jsonb,now(),now() FROM generate_series(1,1001) n`,
        [x.saved.case, randomUUID()],
      );
      const before = await databaseFingerprints(db);
      await assert.rejects(() => businessRead(p, x.f.actor, x.saved.case), { status: 503 });
      assert.deepEqual(await databaseFingerprints(db), before);
    },
  );
  if (failures.length) throw new AggregateError(failures, "Format3 projection matrix failed");
}

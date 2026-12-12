import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { quoteConfirmFixture, type ConfirmUnderTest } from "./quote-confirm-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { approveSingleUnknownLifecycle } from "./quote-lifecycle-fixture";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { businessRead } from "../../src/server/business/service";
import { readAccessQuotes } from "../../src/server/customer/business-projection";
import { confirmAccessQuote } from "../../src/server/customer/business-confirm";
import { businessCustomer } from "./customer-business-fixture";
import { authenticateQuoteV3Customer } from "../../src/server/customer/quote-v3-auth";

export async function quoteConfirmChecks(p: Payload, db: pg.Client, confirm: ConfirmUnderTest) {
  const failures: unknown[] = [];
  async function check(name: string, run: () => Promise<void>) {
    try {
      await run();
      console.log("PASS B11 " + name);
    } catch (error) {
      failures.push(error);
      console.error("FAIL B11 " + name, error);
    }
  }
  for (const legacy of [false, true])
    await check(
      (legacy ? "legacy8" : "native7") +
        " first accepted, actual event/receipt, safe reads and original key zero-write replay",
      async () => {
        const f = await quoteConfirmFixture(p, legacy);
        const caseBefore = await p.findByID({ collection: "service-cases", id: f.x.saved.case });
        const result = { case: f.x.saved.case, quote: f.x.quote.id };
        assert.deepEqual(await confirm(p, f.principal, f.body), result);
        const q = await f.row();
        assert.ok(q);
        assert.equal(q.status, "accepted");
        assert.equal(q.confirmedBy, f.customer.account.id);
        assert.ok(q.confirmedAt);
        assert.notEqual(q.updatedAt, f.body.expectedQuoteUpdatedAt);
        assert.equal(q.contractFingerprint, f.body.expectedQuoteFingerprint);
        assert.deepEqual(q.lines, f.x.quote.lines);
        const c = await p.findByID({ collection: "service-cases", id: f.x.saved.case });
        assert.equal(c.stage, "accepted");
        assert.equal(c.acceptedQuote, f.x.quote.id);
        assert.equal(c.latestQuote, f.x.quote.id);
        assert.equal(c.revision, caseBefore.revision + 1);
        assert.equal(c.resourceConfirmed, false, "confirmation does not fulfill or record payment");
        const events = (
          await db.query("SELECT * FROM service_events WHERE dedupe=$1", [
            `quote-v3:customer:${f.customer.account.id}:${f.body.key}`,
          ])
        ).rows;
        assert.equal(events.length, 1);
        assert.equal(events[0].action, "confirm");
        assert.equal(events[0].actor_id, null);
        assert.equal(events[0].customer_id, f.customer.account.id);
        assert.equal(events[0].reason, null);
        assert.deepEqual(events[0].detail, {
          protocol: "quote-v3",
          quote: f.x.quote.id,
          quoteRevision: f.x.quote.revision,
          contractFingerprint: f.x.quote.contractFingerprint,
          code: "accepted",
        });
        const receipts = (
          await db.query(
            "SELECT record FROM service_quote_v3_receipts WHERE customer_id=$1 AND operation_key=$2",
            [f.customer.account.id, f.body.key],
          )
        ).rows;
        assert.equal(receipts.length, 1);
        assert.equal(receipts[0].record.action, "confirm");
        assert.deepEqual(receipts[0].record.result, {
          ...result,
          quoteRevision: f.x.quote.revision,
          eventID: events[0].id,
          fingerprint: f.x.quote.contractFingerprint,
        });
        const before = await databaseFingerprints(db);
        assert.deepEqual(await confirm(p, f.principal, f.body), { ...result, duplicate: true });
        await assert.rejects(() => confirm(p, f.principal, { ...f.body, key: randomUUID() }), {
          status: 409,
        });
        const staff = await businessRead(p, f.x.f.actor, result.case);
        const event = staff.events.find((e) => e.id === events[0].id);
        assert.ok(event);
        assert.equal(event.reason, null);
        assert.equal(event.customer, null, "safe confirm event hides raw customer identity");
        assert.doesNotMatch(
          JSON.stringify(staff),
          /PRIVATE|costVersion|costDigest|privateIntent|unknownCost/,
        );
        if (!legacy) {
          const view = await readAccessQuotes(p, f.customer.identity, result.case, {
            page: 1,
            limit: 25,
          });
          assert.equal(view.docs.find((q) => q.id === result.quote)?.status, "accepted");
          assert.doesNotMatch(JSON.stringify(view), /PRIVATE|costVersion|unknownCost|reviewReason/);
        }
        assert.deepEqual(await databaseFingerprints(db), before);
      },
    );
  const f = await quoteConfirmFixture(p);
  const stable = await databaseFingerprints(db);
  for (const [name, actor, body, status] of [
    ["cloned principal", { ...f.principal }, f.body, 401],
    ["forged identity", f.customer.identity, f.body, 401],
    [
      "wrong expected customer",
      f.principal,
      { ...f.body, expectedCustomerID: f.customer.account.id + 1 },
      403,
    ],
    ["wrong track", f.principal, { ...f.body, confirmationTrack: "legacy" }, 404],
    [
      "stale ETag",
      f.principal,
      { ...f.body, expectedQuoteUpdatedAt: "2020-01-01T00:00:00.000Z" },
      409,
    ],
    [
      "wrong immutable hash",
      f.principal,
      { ...f.body, expectedQuoteFingerprint: "0".repeat(64) },
      409,
    ],
    ["extra private cost field", f.principal, { ...f.body, costVersionID: 1 }, 400],
    ["old confirmation version", f.principal, { ...f.body, confirmationVersion: 1 }, 400],
    ["old format no downgrade", f.principal, { ...f.body, quote: f.x.f.own.quote.id }, 404],
  ] as const)
    await check(name + " refuses" + status + " with all-table zero writes", async () => {
      await assert.rejects(() => confirm(p, actor as typeof f.principal, body), { status });
      assert.deepEqual(await databaseFingerprints(db), stable);
    });
  await check("old5 confirmation explicitly refuses3 without changing old protocol", async () => {
    const old = {
      action: f.body.action,
      quote: f.body.quote,
      key: f.body.key,
      expectedCustomerID: f.body.expectedCustomerID,
      expectedQuoteUpdatedAt: f.body.expectedQuoteUpdatedAt,
    };
    await assert.rejects(() => confirmAccessQuote(p, f.customer.identity, old), { status: 409 });
    assert.deepEqual(await databaseFingerprints(db), stable);
  });
  await check(
    "native view-only and another valid original Cookie cannot confirm the case",
    async () => {
      const view = await quoteConfirmFixture(p, false, false, true);
      const other = await businessCustomer(p);
      const principal = await authenticateQuoteV3Customer(
        p,
        new Headers({ cookie: `hua-customer=${other.token}` }),
      );
      const before = await databaseFingerprints(db);
      await assert.rejects(() => confirm(p, view.principal, view.body), { status: 404 });
      await assert.rejects(
        () => confirm(p, principal, { ...view.body, expectedCustomerID: other.account.id }),
        { status: 404 },
      );
      assert.deepEqual(await databaseFingerprints(db), before);
    },
  );
  for (const kind of ["confirmedBy", "confirmedAt", "status"] as const)
    await check(
      "original confirmation receipt refuses regressed " + kind + "503 without writes",
      async () => {
        const f = await quoteConfirmFixture(p);
        await confirm(p, f.principal, f.body);
        const before = await databaseFingerprints(db);
        const one = p.db.findOne.bind(p.db);
        let touched = false;
        p.db.findOne = (async (args: Parameters<typeof one>[0]) => {
          const row = await one(args);
          if (!row || args.collection !== "service-quotes") return row;
          touched = true;
          return {
            ...row,
            [kind]:
              kind === "confirmedBy"
                ? f.customer.account.id + 1000000
                : kind === "confirmedAt"
                  ? "2020-01-01T00:00:00.000Z"
                  : "draft",
          };
        }) as typeof one;
        try {
          await assert.rejects(() => confirm(p, f.principal, f.body), { status: 503 });
          assert.equal(touched, true);
          assert.deepEqual(await databaseFingerprints(db), before);
        } finally {
          p.db.findOne = one;
        }
      },
    );
  const original = await quoteConfirmFixture(p);
  await confirm(p, original.principal, original.body);
  const next = await approveSingleUnknownLifecycle(p, original.x.f, {
    ...original.x.f.intent,
    operationKey: randomUUID(),
    expectedCaseRevision: (
      await p.findByID({ collection: "service-cases", id: original.x.saved.case })
    ).revision,
  });
  const retargeted = {
    ...original.body,
    quote: next.quote.id,
    expectedQuoteFingerprint: next.quote.contractFingerprint,
  };
  await check("used key respects visibility of a second, still-unsent quote", async () => {
    const before = await databaseFingerprints(db);
    await assert.rejects(() => confirm(p, original.principal, retargeted), { status: 404 });
    assert.deepEqual(await databaseFingerprints(db), before);
  });
  await quoteV3Action(p, original.x.f.actor, await next.send());
  await check(
    "visible replacement conflicts on used key and staff can read superseded confirmation",
    async () => {
      const before = await databaseFingerprints(db);
      const row = await next.row();
      assert.ok(row);
      await assert.rejects(
        () =>
          confirm(p, original.principal, { ...retargeted, expectedQuoteUpdatedAt: row.updatedAt }),
        { status: 409 },
      );
      const view = await businessRead(p, original.x.f.actor, original.x.saved.case);
      const event = view.events.find((e) => e.action === "confirm");
      assert.ok(event);
      assert.equal(event.customer, null);
      assert.equal(view.quotes.find((q) => q.id === original.body.quote)?.status, "superseded");
      assert.deepEqual(await confirm(p, original.principal, original.body), {
        case: original.x.saved.case,
        quote: original.body.quote,
        duplicate: true,
      });
      assert.deepEqual(await databaseFingerprints(db), before);
    },
  );
  for (const status of ["draft", "sent"] as const) {
    await check(
      "staff confirm event rejects inconsistent stored " + status + " status",
      async () => {
        const before = await databaseFingerprints(db);
        const find = p.db.find.bind(p.db);
        let touched = false;
        p.db.find = (async (args: Parameters<typeof find>[0]) => {
          const result = await find(args);
          if (args.collection !== "service-quotes") return result;
          return {
            ...result,
            docs: result.docs.map((row) => {
              if (row.id !== original.body.quote) return row;
              touched = true;
              return { ...row, status };
            }),
          };
        }) as typeof find;
        try {
          await assert.rejects(() => businessRead(p, original.x.f.actor, original.x.saved.case), {
            status: 503,
          });
          assert.equal(touched, true);
        } finally {
          p.db.find = find;
        }
        assert.deepEqual(await databaseFingerprints(db), before);
      },
    );
  }
  if (failures.length) throw new AggregateError(failures, "B11 confirmation checks failed");
}

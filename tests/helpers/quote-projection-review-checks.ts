import assert from "node:assert/strict";
import type { Payload } from "payload";
import type pg from "pg";
import { businessRead } from "../../src/server/business/service";
import { readAccessCases, readAccessQuotes } from "../../src/server/customer/business-projection";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { businessCustomer, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteProjectionReviewChecks(p: Payload, db: pg.Client) {
  const x = await quoteLifecycleFixture(p, false);
  await quoteV3Action(p, x.f.actor, await x.send());
  const customer = await businessCustomer(p);
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  await businessGrant(p, x.f.admin, customer.account.id, "service-case", x.saved.case, "view");
  const read = () => readAccessQuotes(p, customer.identity, x.saved.case, { page: 1, limit: 25 });
  const before = await databaseFingerprints(db);
  const failures: unknown[] = [];
  const find = p.db.find.bind(p.db),
    findOne = p.db.findOne.bind(p.db);
  const findGlobal = p.findGlobal.bind(p),
    highFind = p.find.bind(p);
  for (const kind of [
    "same-req",
    "foreign-old-event",
    "foreign-stage",
    "old-unpublished",
    "latest-wrong-id",
    "latest-foreign-old",
  ] as const) {
    let touched = false;
    if (kind === "same-req") {
      let transaction: unknown;
      p.findGlobal = (async (args: Parameters<typeof findGlobal>[0]) => {
        if (args.slug === "public-company-settings") {
          touched = true;
          transaction = await args.req?.transactionID;
          assert.ok(transaction, "company options must use the already-owned read transaction");
        }
        return findGlobal(args);
      }) as typeof findGlobal;
      p.find = (async (args: Parameters<typeof highFind>[0]) => {
        if (args.collection === "providers") {
          assert.ok(transaction);
          assert.equal(
            await args.req?.transactionID,
            transaction,
            "provider options share the same transaction",
          );
        }
        return highFind(args);
      }) as typeof highFind;
    } else if (kind.startsWith("latest")) {
      p.db.findOne = (async (args: Parameters<typeof findOne>[0]) => {
        const row = await findOne(args);
        if (args.collection !== "service-quotes" || !args.where || !("id" in args.where))
          return row;
        touched = true;
        return kind === "latest-wrong-id"
          ? x.f.own.quote
          : { ...x.f.own.quote, id: x.quote.id, serviceCase: x.f.foreignCase.c.id };
      }) as typeof findOne;
    } else {
      p.db.find = (async (args: Parameters<typeof find>[0]) => {
        const result = await find(args);
        return {
          ...result,
          docs: result.docs.map((row) => {
            if (args.collection === "service-events" && kind.startsWith("foreign")) {
              touched = true;
              return {
                ...row,
                serviceCase: x.f.foreignCase.c.id,
                dedupe: kind === "foreign-old-event" ? "old" : "quote-v3:stage",
                action: kind === "foreign-old-event" ? "note" : "stage",
                reason: "FOREIGN_PRIVATE_REASON",
                detail:
                  kind === "foreign-old-event"
                    ? { private: "FOREIGN_PRIVATE_DETAIL" }
                    : {
                        protocol: "quote-v3",
                        quote: null,
                        quoteRevision: null,
                        contractFingerprint: null,
                        code: "paused",
                      },
              };
            }
            if (
              args.collection === "service-quotes" &&
              row.id === x.f.own.quote.id &&
              kind === "old-unpublished"
            ) {
              touched = true;
              return { ...row, status: "draft", sentAt: null };
            }
            return row;
          }),
        };
      }) as typeof find;
    }
    try {
      if (kind === "same-req") await businessRead(p, x.f.actor, x.saved.case);
      else
        await assert.rejects(
          kind.startsWith("latest")
            ? () => readAccessCases(p, customer.identity, { page: 1, limit: 25 })
            : kind === "old-unpublished"
              ? read
              : () => businessRead(p, x.f.actor, x.saved.case),
          { status: 503 },
          kind,
        );
      assert.equal(touched, true);
      assert.deepEqual(await databaseFingerprints(db), before);
      console.log("PASS B10 review " + kind + " preserves safe complete reads with zero writes");
    } catch (error) {
      failures.push(error);
      console.error("FAIL B10 review " + kind, error);
    } finally {
      p.db.find = find;
      p.db.findOne = findOne;
      p.findGlobal = findGlobal;
      p.find = highFind;
    }
  }
  await assert.rejects(() => businessRead(p, { ...x.f.actor }, x.saved.case), { status: 401 });
  assert.deepEqual(await databaseFingerprints(db), before);
  if (failures.length) throw new AggregateError(failures, "B10 review regressions failed");
}

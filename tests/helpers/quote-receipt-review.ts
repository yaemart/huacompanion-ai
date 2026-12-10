import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PayloadRequest } from "payload";
import type pg from "pg";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import {
  quoteV3Transaction,
  registerQuoteV3CommitVerification,
  QuoteV3CommitUnknown,
} from "../../src/server/business/quote-v3-transaction";
import { readQuoteV3Receipt } from "../../src/server/business/quote-v3-receipts";
import { databaseFingerprints } from "./database-fingerprints";
import { quotePrivateFixture } from "./quote-private-fixture";
import { quoteEvidenceFixture } from "./quote-evidence-fixture";
import type { quoteCoreAuth } from "./quote-core-auth";

export async function quoteReceiptReview(
  f: Awaited<ReturnType<typeof quotePrivateFixture>>,
  db: pg.Client,
  a: Awaited<ReturnType<typeof quoteCoreAuth>>,
  stageBody: string,
  customerBody: string,
) {
  const p = f.p;
  const adapter = p.db as unknown as PostgresAdapter;
  const find = p.db.findOne.bind(p.db);
  const failures: unknown[] = [];
  async function check(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      console.log(`PASS B05b review ${name}`);
    } catch (error) {
      console.error(`FAIL B05b review ${name}`);
      failures.push(error);
    }
  }
  const read = (body: string, customer = true) =>
    quoteV3Transaction(
      p,
      (req) => readQuoteV3Receipt(p, customer ? a.principal : a.actor, body, req),
      { readOnly: true },
    );
  const transaction = adapter.drizzle.transaction.bind(adapter.drizzle);
  await check("unsigned callback cannot turn an actual failed COMMIT into success", async () => {
    const before = await databaseFingerprints(db);
    let captured!: PayloadRequest;
    let injected = false;
    let nativeFailure: unknown;
    adapter.drizzle.transaction = (async (fn, options) => {
      try {
        return await transaction(async (tx) => {
          const execute = tx.execute.bind(tx);
          tx.execute = (async (statement) => {
            const result = await execute(statement);
            if (statement === "SET CONSTRAINTS ALL IMMEDIATE" && !injected) {
              injected = true;
              await execute("SET CONSTRAINTS ALL DEFERRED");
              const orphan = await f.reserved(captured);
              await f.save(captured, orphan);
            }
            return result;
          }) as typeof execute;
          return fn(tx as never);
        }, options);
      } catch (error) {
        nativeFailure = error;
        throw error;
      }
    }) as typeof transaction;
    try {
      await assert.rejects(
        () =>
          quoteV3Transaction(p, async (req) => {
            captured = req;
            try {
              await registerQuoteV3CommitVerification(p, req, async () => undefined);
            } catch (error) {
              assert.equal((error as { status: number }).status, 503);
            }
            return "must never report rolled-back success";
          }),
        (error: unknown) => error instanceof QuoteV3CommitUnknown && error.outcome === "unknown",
      );
      const e = nativeFailure as { cause?: { code?: string }; code?: string; query?: string };
      assert.equal(e.cause?.code ?? e.code, "23514");
      assert.equal(e.query?.toLowerCase(), "commit");
      assert.deepEqual(await databaseFingerprints(db), before);
    } finally {
      adapter.drizzle.transaction = transaction;
    }
  });
  for (const field of ["quote", "quoteRevision", "contractFingerprint", "extra"])
    await check(`stage actual detail rejects missing/extra field ${field}`, async () => {
      const before = await databaseFingerprints(db);
      p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
        const value = await find(args);
        if (args.collection !== "service-events" || !value) return value;
        const detail = { ...Reflect.get(value, "detail") };
        if (field === "extra") detail.privateCost = "PRIVATE must not become signed evidence";
        else delete detail[field];
        return { ...value, detail };
      }) as typeof find;
      try {
        await assert.rejects(() => read(stageBody, false), { status: 503 });
        assert.deepEqual(await databaseFingerprints(db), before);
      } finally {
        p.db.findOne = find;
      }
    });
  const ownQuote = JSON.parse(customerBody).quote;
  await check("authorized original receipt maps a broken frozen contract to503", async () => {
    const before = await databaseFingerprints(db);
    p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
      const value = await find(args);
      if (args.collection !== "service-quotes" || value?.id !== ownQuote) return value;
      return { ...value, contractFingerprint: "0".repeat(64) };
    }) as typeof find;
    try {
      await assert.rejects(() => read(customerBody), { status: 503 });
      assert.deepEqual(await databaseFingerprints(db), before);
    } finally {
      p.db.findOne = find;
    }
  });
  const other = await quotePrivateFixture(p, `Fictional receipt review ${randomUUID()}`);
  const evidence = await quoteEvidenceFixture(other);
  const foreign = await other.transaction((req) => evidence.quote(req, other.admin.id));
  for (const [name, quote, corrupt] of [
    ["missing", 2147483647, false],
    ["legacy", f.f.quote.id, false],
    ["foreign", foreign.quote.id, false],
    ["foreign-broken", foreign.quote.id, true],
  ] as const)
    await check(`customer target ${name} is uniformly404 before receipt lookup`, async () => {
      const before = await databaseFingerprints(db);
      let receipts = 0;
      p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
        const value = await find(args);
        if (args.collection === "service-quote-v3-receipts") receipts++;
        if (corrupt && args.collection === "service-quotes" && value?.id === quote)
          return { ...value, contractFingerprint: randomUUID() };
        return value;
      }) as typeof find;
      try {
        const body = JSON.stringify({ ...JSON.parse(customerBody), quote });
        await assert.rejects(() => read(body), { status: 404 });
        assert.equal(receipts, 0);
        assert.deepEqual(await databaseFingerprints(db), before);
      } finally {
        p.db.findOne = find;
      }
    });
  if (failures.length) throw new AggregateError(failures, "B05b receipt review regressions");
}

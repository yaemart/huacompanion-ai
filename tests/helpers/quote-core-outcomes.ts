import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PayloadRequest } from "payload";
import type pg from "pg";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import {
  quoteV3Transaction,
  QuoteV3CommitUnknown,
} from "../../src/server/business/quote-v3-transaction";
import { databaseFingerprints } from "./database-fingerprints";
import type { quotePrivateFixture } from "./quote-private-fixture";

export async function quoteCoreOutcomes(
  f: Awaited<ReturnType<typeof quotePrivateFixture>>,
  db: pg.Client,
) {
  const p = f.p,
    adapter = p.db as unknown as PostgresAdapter;
  const before = await databaseFingerprints(db);
  await assert.rejects(
    () =>
      quoteV3Transaction(p, async (req) => {
        const draft = await f.reserved(req);
        await f.save(req, draft);
      }),
    (error: unknown) => code(error) === "23514",
  );
  assert.deepEqual(
    await databaseFingerprints(db),
    before,
    "constraint preflight must roll back all rows",
  );
  const transaction = adapter.drizzle.transaction.bind(adapter.drizzle);
  const initialSessions = Object.keys(adapter.sessions);
  let remaining!: string[];
  adapter.drizzle.transaction = (async (fn, options) =>
    transaction(async (tx) => {
      const config = p.config;
      p.config = new Proxy(config, {
        get(target, key) {
          if (key === "i18n") throw new Error("fixture request setup unavailable");
          return Reflect.get(target, key);
        },
      });
      try {
        return await fn(tx as never);
      } finally {
        p.config = config;
      }
    }, options)) as typeof transaction;
  try {
    await assert.rejects(
      () => quoteV3Transaction(p, async () => assert.fail("setup did not complete")),
      /fixture request setup unavailable/,
    );
  } finally {
    adapter.drizzle.transaction = transaction;
    remaining = Object.keys(adapter.sessions);
    for (const id of remaining) if (!initialSessions.includes(id)) delete adapter.sessions[id];
  }
  assert.deepEqual(
    remaining,
    initialSessions,
    "failed request construction must not leave a transaction session",
  );
  let captured: PayloadRequest | undefined, nativeFailure: unknown;
  adapter.drizzle.transaction = (async (fn, options) => {
    try {
      return await transaction(async (tx) => {
        const execute = tx.execute.bind(tx);
        tx.execute = (async (statement) => {
          const result = await execute(statement);
          if (statement === "SET CONSTRAINTS ALL IMMEDIATE") {
            assert.ok(captured);
            await execute("SET CONSTRAINTS ALL DEFERRED");
            const draft = await f.reserved(captured);
            await f.save(captured, draft);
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
        }),
      unknown,
    );
  } finally {
    adapter.drizzle.transaction = transaction;
  }
  assert.equal(code(nativeFailure), "23514", "actual database COMMIT must reject");
  assert.equal((nativeFailure as { query: string }).query.toLowerCase(), "commit");
  assert.deepEqual(
    await databaseFingerprints(db),
    before,
    "failed native COMMIT must leave zero rows",
  );
  const marker = "Fictional committed reply loss " + randomUUID();
  let dropped = false;
  adapter.drizzle.transaction = (async (fn, options) => {
    const value = await transaction(fn as never, options);
    if (!dropped) {
      dropped = true;
      throw new Error("fixture lost COMMIT response");
    }
    return value;
  }) as typeof transaction;
  try {
    await assert.rejects(
      () =>
        quoteV3Transaction(p, (req) =>
          p.create({ collection: "teams", req, data: { name: marker } }),
        ),
      unknown,
    );
  } finally {
    adapter.drizzle.transaction = transaction;
  }
  assert.equal(
    (await db.query("SELECT count(*)::int n FROM teams WHERE name=$1", [marker])).rows[0].n,
    1,
  );
  const row = await quoteV3Transaction(p, (req) =>
    p.create({ collection: "teams", req, data: { name: "Fictional known successful commit" } }),
  );
  assert.equal(
    (await db.query("SELECT name FROM teams WHERE id=$1", [row.id])).rows[0].name,
    row.name,
  );
  assert.equal(Object.keys(adapter.sessions).length, 0);
  console.log(
    "PASS constraint preflight rollback, actual deferred COMMIT23514, persisted response-loss unknown, known commit and session cleanup",
  );
}
function code(error: unknown) {
  const e = error as { code?: string; cause?: { code?: string } };
  return e.cause?.code ?? e.code;
}
function unknown(error: unknown) {
  return (
    error instanceof QuoteV3CommitUnknown && error.status === 503 && error.outcome === "unknown"
  );
}

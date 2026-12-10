import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { QuoteV3CreateIntent } from "../../src/lib/quote-v3-types";
import {
  quoteCatalogOptions,
  resolveQuoteCatalogReferencesInTransaction,
} from "../../src/server/business/quote-v3-catalog";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import { databaseFingerprints } from "./database-fingerprints";
import type { quoteOptionsFixture } from "./quote-options-fixture";

export async function quoteOptionsReview(
  f: Awaited<ReturnType<typeof quoteOptionsFixture>>,
  db: pg.Client,
  intent: QuoteV3CreateIntent,
  first: Awaited<ReturnType<typeof resolveQuoteCatalogReferencesInTransaction>>,
) {
  const p = f.p;
  const actor = f.actors.get(f.operator.id)!;
  const resolve = (value = intent, original?: typeof first) =>
    quoteV3Transaction(p, (req) =>
      resolveQuoteCatalogReferencesInTransaction(p, actor, value, req, original),
    );
  const failures: string[] = [];
  async function check(name: string, run: () => Promise<void>) {
    try {
      await run();
      console.log("PASS B06a review " + name);
    } catch (error) {
      failures.push(name);
      console.log("FAIL B06a review " + name, error);
    }
  }
  await check("trusted jsonb key order is semantic equality", async () => {
    const original = (await db.query("SELECT $1::jsonb original", [JSON.stringify(first)])).rows[0]
      .original as typeof first;
    assert.deepEqual(original, first);
    assert.notEqual(
      JSON.stringify(original.lines[0].reference),
      JSON.stringify(first.lines[0].reference),
    );
    const before = await databaseFingerprints(db);
    await resolve(intent, original);
    assert.deepEqual(await databaseFingerprints(db), before);
  });
  await check(
    "30 lines read only selected capabilities within bounded entity queries",
    async () => {
      const body = structuredClone(intent);
      body.quote.lines = Array.from({ length: 30 }, () => ({
        ...structuredClone(intent.quote.lines[0]),
        clientLineKey: randomUUID(),
      }));
      const find = p.find.bind(p);
      let entityReads = 0;
      let capabilityRows = 0;
      const before = await databaseFingerprints(db);
      p.find = (async (args: Parameters<typeof find>[0]) => {
        const result = await find(args);
        if (args.collection === "staff" || args.collection === "providers") entityReads++;
        if (args.collection === "provider-capabilities") capabilityRows += result.docs.length;
        return result;
      }) as typeof find;
      try {
        const result = await resolve(body);
        assert.equal(result.lines.length, 30);
        assert.ok(entityReads <= 100, `30 lines produced ${entityReads} entity reads`);
        assert.equal(capabilityRows, 30, "write resolution must not enumerate other capabilities");
        assert.deepEqual(await databaseFingerprints(db), before);
      } finally {
        p.find = find;
      }
    },
  );
  await check("partial appointment overlap rejects options and exact references", async () => {
    const partial = await f.createPrice({ validUntil: f.at(24.5), baseMinor: 9000 });
    const before = await databaseFingerprints(db);
    try {
      await assert.rejects(() => quoteCatalogOptions(p, actor, f.query), { status: 503 });
      await assert.rejects(() => resolve(), { status: 503 });
      assert.deepEqual(await databaseFingerprints(db), before);
    } finally {
      await f.retirePrice(partial);
    }
  });
  await check("1001 disjoint expired effective prices do not exhaust current options", async () => {
    const base = (
      await db.query("SELECT to_jsonb(v) v FROM catalog_price_versions v WHERE id=$1", [f.price.id])
    ).rows[0].v;
    const rows = Array.from({ length: 1001 }, (_, i) => {
      const start = f.at(-1040 + i);
      const end = f.at(-1039 + i);
      return {
        ...base,
        version: 10000 + i,
        revision: 1,
        state: "draft",
        reviewed_by_id: null,
        reviewed_at: null,
        review_reason: null,
        valid_from: start,
        valid_until: end,
        definition: { ...base.definition, validFrom: start, validUntil: end },
      };
    });
    const columns = Object.keys(base).filter((key) => key !== "id");
    assert.ok(columns.every((key) => /^[a-z_]+$/.test(key)));
    const names = columns.map((key) => `"${key}"`).join(",");
    const ids = (
      await db.query(
        `INSERT INTO catalog_price_versions (${names}) SELECT ${names}
        FROM jsonb_populate_recordset(NULL::catalog_price_versions,$1::jsonb) RETURNING id`,
        [JSON.stringify(rows)],
      )
    ).rows.map((row) => row.id as number);
    await db.query(
      "UPDATE catalog_price_versions SET state='review',revision=2 WHERE id=ANY($1::int[])",
      [ids],
    );
    await db.query(
      `UPDATE catalog_price_versions SET state='effective',revision=3,reviewed_by_id=$2,
      reviewed_at=valid_from-interval '1 hour',review_reason='Fictional historical approval'
      WHERE id=ANY($1::int[])`,
      [ids, f.manager.id],
    );
    assert.equal(ids.length, 1001);
    const before = await databaseFingerprints(db);
    assert.equal((await quoteCatalogOptions(p, actor, f.query)).price?.id, f.price.id);
    assert.equal((await resolve()).lines[0].reference.priceID, f.price.id);
    assert.deepEqual(await databaseFingerprints(db), before);
  });
  assert.deepEqual(failures, [], "all retained Important review regressions must pass");
}

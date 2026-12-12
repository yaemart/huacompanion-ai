import assert from "node:assert/strict";
import pg from "pg";
import type { Payload, PayloadRequest } from "payload";
import { quoteV3Session } from "../../src/server/business/quote-v3-transaction";

const collections = new Set([
  "service-quote-cost-snapshots",
  "catalog-cost-versions",
  "service-quote-catalog-links",
  "service-quote-v3-review-proofs",
]);
export function observePrivateReads(p: Payload) {
  const prototype = privateDriverPrototype(p);
  const original = prototype.query;
  const find = p.db.find.bind(p.db),
    one = p.db.findOne.bind(p.db);
  const requests = new Set<object>(),
    pids = new Set<unknown>();
  let queries = 0;
  prototype.query = function (this: pg.Client, ...args: unknown[]) {
    const first = args[0];
    const text =
      typeof first === "string"
        ? first
        : first && typeof first === "object"
          ? Reflect.get(first, "text")
          : "";
    if (
      typeof text === "string" &&
      (/\b(?:from|join)\s+(?:"?\w+"?\.)?"?(?:service_quote_cost_snapshots|catalog_cost_versions|service_quote_catalog_links|service_quote_v3_review_proofs)"?\b/i.test(
        text,
      ) ||
        /quote_v3_evidence_state\s*\(/i.test(text))
    ) {
      queries++;
      pids.add(Reflect.get(this, "processID"));
    }
    return Reflect.apply(original, this, args);
  } as typeof original;
  async function owned(args: Parameters<typeof find>[0]) {
    if (!collections.has(args.collection)) return;
    assert.ok(args.req, "private rows must use the owned request");
    assert.equal((await quoteV3Session(p, args.req as PayloadRequest)).readOnly, true);
    requests.add(args.req);
  }
  p.db.find = (async (args: Parameters<typeof find>[0]) => {
    await owned(args);
    return find(args);
  }) as typeof find;
  p.db.findOne = (async (args: Parameters<typeof one>[0]) => {
    await owned(args);
    return one(args);
  }) as typeof one;
  return {
    get queries() {
      return queries;
    },
    assertSingleOwnedRead() {
      assert.ok(queries > 0, "observer must see actual private SQL");
      assert.equal(requests.size, 1);
      assert.equal(pids.size, 1);
      assert.equal(typeof [...pids][0], "number");
    },
    restore() {
      prototype.query = original;
      p.db.find = find;
      p.db.findOne = one;
    },
  };
}
export function privateDriverPrototype(p: Payload): typeof pg.Client.prototype {
  const driver = Reflect.get(p.db, "pg");
  assert.ok(driver && typeof driver === "object");
  const client = Reflect.get(driver, "Client");
  assert.equal(typeof client, "function");
  return (client as typeof pg.Client).prototype;
}

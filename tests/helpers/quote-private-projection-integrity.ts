import assert from "node:assert/strict";
import pg from "pg";
import type { Payload } from "payload";
import { readQuoteV3Private } from "../../src/server/business/quote-v3-projection";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { privateDriverPrototype } from "./quote-private-read-observer";

export async function quotePrivateProjectionIntegrity(p: Payload, db: pg.Client) {
  const x = await quoteLifecycleFixture(p, true);
  const query = {
    expectedActorID: x.f.manager.id,
    caseID: x.saved.case,
    quote: x.quote.id,
    expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: x.saved.case }))
      .revision,
  };
  const before = await databaseFingerprints(db);
  const find = p.db.find.bind(p.db),
    one = p.db.findOne.bind(p.db);
  const prototype = privateDriverPrototype(p);
  const driver = prototype.query;
  const failures: unknown[] = [];
  for (const kind of [
    "link-identity",
    "link-price",
    "link-capability",
    "link-staff",
    "link-provider",
    "cost-version-identity",
    "missing-snapshot",
    "snapshot-quote",
    "snapshot-known-version",
    "snapshot-unknown-version",
    "snapshot-amount",
    "snapshot-definition",
    "cost-definition",
    "proof-signature",
    "proof-reason",
    "event-actor",
  ] as const) {
    let touched = false;
    p.db.find = (async (args: Parameters<typeof find>[0]) => {
      const result = await find(args);
      if (
        args.collection !== "service-quote-cost-snapshots" ||
        (!kind.startsWith("snapshot") && kind !== "missing-snapshot")
      )
        return result;
      touched = true;
      if (kind === "missing-snapshot") return { ...result, docs: result.docs.slice(1) };
      return {
        ...result,
        docs: result.docs.map((row) => {
          if (kind === "snapshot-quote") return { ...row, quote: x.f.foreignCase.quote.id };
          if (kind === "snapshot-known-version" || kind === "snapshot-unknown-version") {
            const snapshot = Reflect.get(row, "snapshot");
            const known = snapshot.completeness === "complete";
            return known === (kind === "snapshot-known-version")
              ? { ...row, costVersion: x.cost!.id + 1000000 }
              : row;
          }
          if (kind === "snapshot-definition")
            return { ...row, definition: { PRIVATE_POISONED: true } };
          const snapshot = Reflect.get(row, "snapshot");
          return { ...row, snapshot: { ...snapshot, unitCostMinor: 0 } };
        }),
      };
    }) as typeof find;
    p.db.findOne = (async (args: Parameters<typeof one>[0]) => {
      const row = await one(args);
      if (!row) return row;
      if (kind === "link-identity" && args.collection === "service-quote-catalog-links") {
        touched = true;
        return {
          ...row,
          quote: x.f.foreignCase.quote.id,
          lineId: "11111111-1111-4111-8111-111111111111",
        };
      }
      if (kind.startsWith("link-") && args.collection === "service-quote-catalog-links") {
        touched = true;
        return { ...row, [kind.slice(5)]: x.f.other.id + 1000000 };
      }
      if (args.collection === "catalog-cost-versions" && kind.startsWith("cost-")) {
        touched = true;
        if (kind === "cost-version-identity") return { ...row, id: x.cost!.id + 1000000 };
        const d = Reflect.get(row, "definition");
        return { ...row, definition: { ...d, scopeRevision: "PRIVATE_BAD_SCOPE" } };
      }
      if (kind === "event-actor" && args.collection === "service-events") {
        touched = true;
        return { ...row, actor: x.f.other.id };
      }
      return row;
    }) as typeof one;
    if (kind.startsWith("proof-"))
      prototype.query = function (this: pg.Client, ...args: unknown[]) {
        const first = args[0];
        const text =
          typeof first === "string"
            ? first
            : first && typeof first === "object"
              ? Reflect.get(first, "text")
              : "";
        const result = Reflect.apply(driver, this, args);
        if (typeof text !== "string" || !/SELECT p\.record,p\.review_event_id/i.test(text))
          return result;
        return result.then((rows: pg.QueryResult) => {
          touched = true;
          return {
            ...rows,
            rows: rows.rows.map((row) => ({
              ...row,
              record: {
                ...row.record,
                ...(kind === "proof-signature"
                  ? { signature: "0".repeat(64) }
                  : { reason: "PRIVATE_FORGED_REASON" }),
              },
            })),
          };
        });
      } as typeof driver;
    try {
      await assert.rejects(
        () => readQuoteV3Private(p, x.manager, query),
        (error: unknown) => {
          assert.equal(Reflect.get(error as object, "status"), 503);
          assert.doesNotMatch(
            String(error),
            /PRIVATE_POISONED|PRIVATE_BAD_SCOPE|PRIVATE_FORGED_REASON/,
          );
          return true;
        },
        kind,
      );
      assert.equal(touched, true, kind + " must alter actual returned rows");
      assert.deepEqual(await databaseFingerprints(db), before);
      console.log(
        "PASS B10b actual corrupted " +
          kind +
          " refuses the whole private read503 with zero writes",
      );
    } catch (error) {
      failures.push(error);
      console.error("FAIL B10b private integrity " + kind, error);
    } finally {
      p.db.find = find;
      p.db.findOne = one;
      prototype.query = driver;
    }
  }
  if (failures.length) throw new AggregateError(failures, "Private integrity checks failed");
}

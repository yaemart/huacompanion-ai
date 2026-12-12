import assert from "node:assert/strict";
import type { Payload } from "payload";
import type pg from "pg";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { businessRead } from "../../src/server/business/service";
import { readAccessQuotes } from "../../src/server/customer/business-projection";
import { readQuoteV3Private } from "../../src/server/business/quote-v3-projection";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { businessCustomer, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { quoteV3Record } from "../../src/lib/quote-v3-contract";

export async function quoteProjectionChecks(p: Payload, db: pg.Client) {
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
  await check(
    "customer receives complete frozen format3, fingerprint and public parties without private fields",
    async () => {
      const x = await quoteLifecycleFixture(p, true);
      await quoteV3Action(p, x.f.actor, await x.send());
      const customer = await businessCustomer(p);
      await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
      await businessGrant(p, x.f.admin, customer.account.id, "service-case", x.saved.case, "view");
      const before = await databaseFingerprints(db);
      const page = await readAccessQuotes(p, customer.identity, x.saved.case, {
        page: 1,
        limit: 25,
      });
      const q = page.docs.find((row) => row.id === x.quote.id);
      assert.ok(
        q,
        JSON.stringify({
          expected: x.quote.id,
          docs: page.docs.map((r) => ({ id: r.id, type: typeof r.id, format: r.lineFormat })),
        }),
      );
      assert.equal(q.lineFormat, 3);
      assert.equal(q.contractFingerprint, x.quote.contractFingerprint);
      assert.deepEqual(q.lines, x.quote.lines);
      assert.doesNotMatch(
        JSON.stringify(q),
        /PRIVATE|costVersion|costDigest|privateIntent|unknownCost|reviewReason/,
      );
      assert.deepEqual(await databaseFingerprints(db), before);
    },
  );
  await check(
    "staff format3 uses public contract, metadata review and no cost or legacy margin in common view",
    async () => {
      const x = await quoteLifecycleFixture(p, true);
      const before = await databaseFingerprints(db);
      const view = await businessRead(p, x.manager, x.saved.case);
      const q = view.quotes.find((row) => row.id === x.quote.id);
      assert.ok(
        q,
        JSON.stringify({
          expected: x.quote.id,
          docs: view.quotes.map((r) => ({ id: r.id, type: typeof r.id, format: r.lineFormat })),
        }),
      );
      assert.deepEqual(q.lines, x.quote.lines);
      assert.equal(q.review.state, "approved");
      for (const key of ["internalCostMinor", "margin", "lineCosts", "costDigest", "proof"])
        assert.equal(Object.hasOwn(q, key), false, key + " requires the independent private read");
      assert.doesNotMatch(JSON.stringify(q), /PRIVATE|costVersion|unknownCost/);
      assert.deepEqual(await databaseFingerprints(db), before);
    },
  );
  await check(
    "format3 event whitelist does not relay stored extra private reasons, sets or hashes",
    async () => {
      const x = await quoteLifecycleFixture(p, false);
      const find = p.db.find.bind(p.db);
      let poisoned = false;
      p.db.find = (async (args: Parameters<typeof find>[0]) => {
        const result = await find(args);
        if (args.collection !== "service-events") return result;
        poisoned = true;
        return {
          ...result,
          docs: result.docs.map((row) => {
            if (!String(Reflect.get(row, "dedupe")).startsWith("quote-v3:")) return row;
            const detail = Reflect.get(row, "detail");
            return {
              ...row,
              reason: "PRIVATE_EVENT_REASON",
              detail: {
                ...(detail && typeof detail === "object" ? detail : {}),
                privateCostDigest: "PRIVATE_COST_HASH",
                unknownCost: ["PRIVATE_UNKNOWN_LINE"],
              },
            };
          }),
        };
      }) as typeof find;
      const before = await databaseFingerprints(db);
      try {
        const view = await businessRead(p, x.f.actor, x.saved.case);
        assert.equal(
          poisoned,
          true,
          "actual low-level event rows must contain the private canaries",
        );
        assert.doesNotMatch(JSON.stringify(view.events), /PRIVATE|privateCostDigest|unknownCost/);
      } finally {
        p.db.find = find;
      }
      assert.deepEqual(await databaseFingerprints(db), before);
    },
  );
  await check(
    "private manager read returns exact frozen costs, pending unknown estimate and actual signed proof",
    async () => {
      const x = await quoteLifecycleFixture(p, true);
      const before = await databaseFingerprints(db);
      const query = {
        expectedActorID: x.f.manager.id,
        caseID: x.saved.case,
        expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: x.saved.case }))
          .revision,
        quote: x.quote.id,
      };
      const value = quoteV3Record(await readQuoteV3Private(p, x.manager, query));
      assert.equal(value.quote, x.quote.id);
      assert.equal(value.case, x.saved.case);
      assert.equal(value.contractFingerprint, x.quote.contractFingerprint);
      assert.deepEqual(value.estimate, {
        completeness: "unknown",
        label: "待核对",
        totalCostMinor: null,
        totalMarginMinor: null,
      });
      assert.ok(Array.isArray(value.costs));
      const snapshots = value.costs.map((v) => quoteV3Record(quoteV3Record(v).snapshot));
      assert.deepEqual(
        snapshots.map((s) => [s.completeness, s.unitCostMinor, s.lineCostMinor]),
        [
          ["unknown", null, null],
          ["complete", 835, 1670],
          ["unknown", null, null],
        ],
      );
      const known = quoteV3Record(value.costs[1]);
      assert.equal(quoteV3Record(known.definition).kind, "cost");
      const proof = quoteV3Record(value.proof);
      const record = quoteV3Record(proof.record);
      assert.equal(record.reason, "REVIEW_PRIVATE_RAW_REASON 明确确认当前责任和未知成本");
      assert.deepEqual(
        quoteV3Record(record.confirmed).unknownCost,
        [x.quote.lines[0].lineId, x.quote.lines[2].lineId].sort(),
      );
      const rows = (
        await db.query(
          "SELECT review_event_id,record FROM service_quote_v3_review_proofs WHERE quote_id=$1",
          [x.quote.id],
        )
      ).rows;
      assert.equal(rows.length, 1);
      assert.equal(proof.eventID, rows[0].review_event_id);
      assert.deepEqual(record, rows[0].record);
      assert.deepEqual(await databaseFingerprints(db), before);
    },
  );
  if (failures.length) throw new AggregateError(failures, "Format3 projection checks failed");
}

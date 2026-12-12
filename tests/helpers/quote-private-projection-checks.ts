import assert from "node:assert/strict";
import type { Payload } from "payload";
import type pg from "pg";
import { readQuoteV3Private } from "../../src/server/business/quote-v3-projection";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteV3Record } from "../../src/lib/quote-v3-contract";
import { quoteCommandFixture } from "./quote-command-fixture";
import { assemblyCost } from "./quote-assembly-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { randomUUID } from "node:crypto";

export async function privateCostFixture(p: Payload, free = false, count = 1) {
  const f = await quoteCommandFixture(p);
  const cost = await assemblyCost(
    f,
    free
      ? {
          labor: Object.fromEntries(
            ["presale", "preparation", "travel-wait", "onsite", "aftercare"].map((key) => [
              key,
              { minutes: 0, hourlyMinor: 0 },
            ]),
          ),
        }
      : {},
  );
  const manager = f.actors.get(f.manager.id)!;
  const body = structuredClone(f.intent);
  body.expectedActorID = f.manager.id;
  body.quote.lines = Array.from({ length: count }, () => ({
    ...structuredClone(body.quote.lines[0]),
    clientLineKey: randomUUID(),
    costVersionID: cost.id,
  }));
  const saved = await quoteV3Action(p, manager, body);
  const query = async () => ({
    expectedActorID: f.manager.id,
    caseID: saved.case,
    expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: saved.case }))
      .revision,
    quote: saved.quote,
  });
  return { f, manager, saved, query, cost };
}

export async function quotePrivateProjectionChecks(p: Payload, db: pg.Client) {
  const failures: unknown[] = [];
  for (const free of [false, true]) {
    const x = await privateCostFixture(p, free);
    const query = await x.query();
    const before = await databaseFingerprints(db);
    try {
      const value = quoteV3Record(await readQuoteV3Private(p, x.manager, query));
      assert.deepEqual(value.estimate, {
        completeness: "complete",
        label: "预计成本",
        totalCostMinor: free ? 0 : 1670,
        totalMarginMinor: free ? 20000 : 18330,
      });
      assert.equal(value.proof, null, "a new draft has no private approval proof");
      assert.ok(Array.isArray(value.costs));
      assert.equal(value.costs.length, 1);
      const c = quoteV3Record(quoteV3Record(value.costs[0]).snapshot);
      assert.equal(c.costVersion, x.cost.id);
      assert.equal(c.unitCostMinor, free ? 0 : 835);
      assert.equal(c.lineCostMinor, free ? 0 : 1670);
      assert.deepEqual(c.missing, []);
      assert.deepEqual(await databaseFingerprints(db), before);
      console.log(
        "PASS B10b " +
          (free
            ? "explicit free cost stays complete0"
            : "complete known draft cost has exact estimated totals") +
          " without writes",
      );
    } catch (error) {
      failures.push(error);
      console.error("FAIL B10b complete cost free=" + free, error);
    }
  }
  if (failures.length) throw new AggregateError(failures, "Private cost reads failed");
}

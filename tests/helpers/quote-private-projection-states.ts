import assert from "node:assert/strict";
import type { Payload } from "payload";
import type pg from "pg";
import { readQuoteV3Private } from "../../src/server/business/quote-v3-projection";
import { quoteV3Record } from "../../src/lib/quote-v3-contract";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteDecisionFixture } from "./quote-decision-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quotePrivateProjectionStates(p: Payload, db: pg.Client) {
  const x = await quoteDecisionFixture(p, true);
  const query = async () => ({
    expectedActorID: x.f.manager.id,
    caseID: x.saved.case,
    quote: x.quote.id,
    expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: x.saved.case }))
      .revision,
  });
  const before = await databaseFingerprints(db);
  const pending = quoteV3Record(await readQuoteV3Private(p, x.manager, await query()));
  assert.equal(pending.proof, null);
  assert.deepEqual(
    await readQuoteV3Private(p, x.f.actors.get(x.f.admin.id)!, {
      ...(await query()),
      expectedActorID: x.f.admin.id,
    }),
    pending,
  );
  assert.deepEqual(await databaseFingerprints(db), before);
  await quoteV3Action(p, x.manager, await x.decision(x.manager, "rejected"));
  const rejectedBefore = await databaseFingerprints(db);
  const rejected = quoteV3Record(await readQuoteV3Private(p, x.manager, await query()));
  const proof = quoteV3Record(rejected.proof);
  const record = quoteV3Record(proof.record);
  assert.equal(record.decision, "rejected");
  assert.equal(proof.reviewer, x.f.manager.id);
  assert.equal(record.reason, "REVIEW_PRIVATE_RAW_REASON 明确确认当前责任和未知成本");
  assert.deepEqual(record.confirmed, x.required);
  assert.deepEqual(rejected.costs, pending.costs);
  assert.deepEqual(rejected.estimate, pending.estimate);
  const queryBody = await query();
  const one = p.db.findOne.bind(p.db);
  for (const kind of ["metadata-approved", "metadata-pending", "missing-event"] as const) {
    let touched = false;
    p.db.findOne = (async (args: Parameters<typeof one>[0]) => {
      const row = await one(args);
      if (kind === "missing-event" && args.collection === "service-events") {
        touched = true;
        return null;
      }
      if (
        kind !== "missing-event" &&
        row &&
        args.collection === "service-quotes" &&
        args.select?.reviewStatus
      ) {
        touched = true;
        return { ...row, reviewStatus: kind === "metadata-approved" ? "approved" : "pending" };
      }
      return row;
    }) as typeof one;
    try {
      await assert.rejects(() => readQuoteV3Private(p, x.manager, queryBody), { status: 503 });
      assert.equal(touched, true);
    } finally {
      p.db.findOne = one;
    }
  }
  assert.deepEqual(await databaseFingerprints(db), rejectedBefore);
  console.log(
    "PASS B10b pending proof null, native admin same private costs, actual rejected proof; forged metadata/missing event503, zero writes",
  );
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mock } from "node:test";
import type { Payload } from "payload";
import type pg from "pg";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import { validateQuoteV3Stored } from "../../src/lib/quote-v3-contract";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import { quoteDecisionFixture } from "./quote-decision-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteDecisionStates(p: Payload, db: pg.Client) {
  const self = await quoteDecisionFixture(p, false);
  const promoted = await p.update({
    collection: "staff",
    id: self.f.operator.id,
    user: self.f.admin,
    data: { role: "manager" },
  });
  const author = await self.f.refresh(promoted);
  const stable = await databaseFingerprints(db);
  for (const flag of [false, true])
    await assert.rejects(
      async () => quoteV3Action(p, author, { ...(await self.decision(author)), selfReview: flag }),
      { status: 403 },
    );
  const admin = self.f.actors.get(self.f.admin.id)!;
  await assert.rejects(
    async () => quoteV3Action(p, admin, { ...(await self.decision(admin)), selfReview: true }),
    { status: 403 },
  );
  assert.deepEqual(await databaseFingerprints(db), stable);
  const own = await quoteDecisionFixture(p);
  const ownAdmin = own.f.actors.get(own.f.admin.id)!;
  const explicit = { ...(await own.decision(ownAdmin)), selfReview: true };
  const a = await quoteV3Action(p, ownAdmin, explicit);
  const proof = (
    await db.query("SELECT record FROM service_quote_v3_review_proofs WHERE review_event_id=$1", [
      a.eventID,
    ])
  ).rows[0].record;
  assert.equal(proof.selfReview, true);
  assert.equal(proof.reason, explicit.reason);
  assert.equal((await own.row())!.reviewReason, null);
  console.log(
    "PASS B08b manager author cannot self-review; administrator exception must match actual author and explicit reason",
  );

  for (const target of [
    "service-quotes",
    "service-cases",
    "service-events",
    "service-quote-v3-review-proofs",
    "service-quote-v3-receipts",
  ]) {
    const x = await quoteDecisionFixture(p);
    const before = await databaseFingerprints(db);
    const body = await x.decision();
    const update = p.db.updateOne.bind(p.db),
      create = p.db.create.bind(p.db);
    let hit = false;
    p.db.updateOne = (async (args: Parameters<typeof update>[0]) => {
      const value = await update(args);
      if (args.collection === target) {
        hit = true;
        throw Error("REVIEW_PRIVATE_AFTER_WRITE");
      }
      return value;
    }) as typeof update;
    p.db.create = (async (args: Parameters<typeof create>[0]) => {
      const value = await create(args);
      if (args.collection === target) {
        hit = true;
        throw Error("REVIEW_PRIVATE_AFTER_WRITE");
      }
      return value;
    }) as typeof create;
    try {
      await assert.rejects(
        () => quoteV3Action(p, x.manager, body),
        (e: unknown) => {
          assert.equal((e as { status: number }).status, 503);
          assert.doesNotMatch(String(e), /PRIVATE|cost|成本/i);
          return true;
        },
      );
      assert.equal(hit, true, target + " actual write must have occurred");
    } finally {
      p.db.updateOne = update;
      p.db.create = create;
    }
    assert.deepEqual(await databaseFingerprints(db), before, target + " all rows must roll back");
  }
  console.log(
    "PASS B08b five actual post-write failures roll back quote/case/event/proof/receipt and keep private errors generic",
  );

  for (const kind of ["price", "capability", "collection", "cost", "expiry"] as const) {
    const x = await quoteDecisionFixture(
      p,
      true,
      kind === "expiry" ? new Date(Date.now() + 60000).toISOString() : undefined,
    );
    if (kind === "price") {
      await x.f.retirePrice(x.f.price);
      await x.f.createPrice({ baseMinor: 22222 });
    }
    if (kind === "capability")
      await p.update({
        collection: "provider-capabilities",
        id: x.f.capability.id,
        context: { capabilityWriteToken },
        data: {
          revision: x.f.capability.revision + 1,
          checkedAt: new Date().toISOString(),
          qualificationBasis: "CHANGED_PRIVATE_QUALIFICATION",
        },
      });
    if (kind === "collection")
      await p.updateGlobal({
        slug: "public-company-settings",
        user: x.f.admin,
        data: { allowQuoteCollection: false },
      });
    if (kind === "cost")
      await p.update({
        collection: "catalog-cost-versions",
        id: x.cost!.id,
        context: { versionStorageToken },
        data: {
          state: "retired",
          revision: x.cost!.revision + 1,
          retireReason: "PRIVATE_COST_RETIREMENT",
        },
      });
    const body = await x.decision();
    const before = await databaseFingerprints(db);
    if (kind === "expiry") mock.timers.enable({ apis: ["Date"], now: Date.now() + 120000 });
    try {
      await assert.rejects(() => quoteV3Action(p, x.manager, body), { status: 409 });
      assert.deepEqual(await databaseFingerprints(db), before);
      const returned = {
        ...body,
        operationKey: randomUUID(),
        decision: "rejected" as const,
        confirmations: {
          responsibility: [x.quote.lines[0].lineId],
          priceAdjustment: [],
          collection: [],
          unknownCost: [],
        },
      };
      await quoteV3Action(p, x.manager, returned);
      assert.equal((await x.row())!.reviewStatus, "rejected");
      assert.equal((await x.row())!.reviewReason, null);
      assert.deepEqual(validateQuoteV3Stored(await x.row()), x.quote);
      const after = await databaseFingerprints(db);
      await assert.rejects(async () => quoteV3Action(p, x.manager, await x.command(x.manager)), {
        status: 409,
      });
      assert.deepEqual(await databaseFingerprints(db), after);
    } finally {
      if (kind === "expiry") mock.timers.reset();
    }
    console.log(
      "PASS B08b approval refuses changed original " +
        kind +
        "; rejection accepts valid subset without refreshing frozen contract",
    );
  }
  const paused = await quoteDecisionFixture(p, false);
  await quoteV3Transaction(p, async (req) => {
    const c = await p.findByID({ collection: "service-cases", id: paused.saved.case, req });
    await p.db.updateOne({
      collection: "service-cases",
      id: c.id,
      req,
      data: { stage: "paused", revision: c.revision + 1 },
    });
  });
  const rejection = await paused.decision(paused.manager, "rejected");
  const bad = structuredClone(rejection);
  bad.confirmations.unknownCost.push(randomUUID());
  const before = await databaseFingerprints(db);
  await assert.rejects(() => quoteV3Action(p, paused.manager, bad), { status: 409 });
  assert.deepEqual(await databaseFingerprints(db), before);
  rejection.confirmations = {
    responsibility: [],
    priceAdjustment: [],
    collection: [],
    unknownCost: [],
  };
  await quoteV3Action(p, paused.manager, rejection);
  assert.equal(
    (await p.findByID({ collection: "service-cases", id: paused.saved.case })).stage,
    "paused",
  );
  assert.deepEqual(validateQuoteV3Stored(await paused.row()), paused.quote);
  console.log(
    "PASS B08b paused pending quote can record rejection with empty confirmations; extra rejection IDs refuse409 and stage stays paused",
  );
}

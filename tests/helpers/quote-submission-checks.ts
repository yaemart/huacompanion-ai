import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import { quoteCatalogContext } from "../../src/server/business/quote-v3-catalog";
import { revalidateQuoteV3Review } from "../../src/server/business/quote-v3-revalidate";
import { validateQuoteV3Stored } from "../../src/lib/quote-v3-contract";
import { businessRead } from "../../src/server/business/service";
import { databaseFingerprints } from "./database-fingerprints";
import { quoteSubmissionFixture } from "./quote-submission-fixture";

export async function quoteSubmissionChecks(p: Payload, db: pg.Client) {
  const x = await quoteSubmissionFixture(p, true);
  const { f } = x;
  const body = await x.command();
  const before = await databaseFingerprints(db);
  const c = await p.findByID({ collection: "service-cases", id: body.caseID, depth: 0 });
  const publicBefore = JSON.stringify(x.quote);
  await assert.rejects(() => quoteV3Action(p, { ...f.actor }, body), { status: 401 });
  await assert.rejects(
    () =>
      quoteV3Action(p, f.actor, { ...body, expectedCaseRevision: body.expectedCaseRevision - 1 }),
    { status: 409 },
  );
  await assert.rejects(
    () => quoteV3Action(p, f.actor, { ...body, expectedQuoteUpdatedAt: f.at(-1) }),
    { status: 409 },
  );
  await assert.rejects(
    () => quoteV3Action(p, f.actor, { ...body, quote: f.foreignCase.quote.id }),
    { status: 404 },
  );
  await assert.rejects(
    () => quoteV3Action(p, f.actors.get(f.other.id)!, { ...body, expectedActorID: f.other.id }),
    { status: 404 },
  );
  assert.deepEqual(await databaseFingerprints(db), before);
  await quoteV3Transaction(p, async (req) => {
    const scope = await quoteCatalogContext(p, f.actor, body, req, true);
    await assert.rejects(
      () =>
        revalidateQuoteV3Review(
          p,
          f.actor,
          req,
          { ...scope },
          x.quote.id,
          body.expectedQuoteUpdatedAt,
          body.operationKey,
        ),
      { status: 503 },
    );
    const result = await revalidateQuoteV3Review(
      p,
      f.actor,
      req,
      scope,
      x.quote.id,
      body.expectedQuoteUpdatedAt,
      body.operationKey,
    );
    assert.deepEqual(Object.keys(result).sort(), ["quote", "updatedAt"]);
    assert.equal(JSON.stringify(result).includes("costDigest"), false);
    assert.equal(JSON.stringify(result).includes("completeness"), false);
  });
  const update = p.db.updateOne.bind(p.db),
    create = p.db.create.bind(p.db);
  for (const target of [
    "service-quotes",
    "service-cases",
    "service-events",
    "service-quote-v3-receipts",
  ]) {
    let hit = false;
    p.db.updateOne = (async (args: Parameters<typeof update>[0]) => {
      const value = await update(args);
      if (args.collection === target) {
        hit = true;
        throw Error("COST_PRIVATE_FAULT");
      }
      return value;
    }) as typeof update;
    p.db.create = (async (args: Parameters<typeof create>[0]) => {
      const value = await create(args);
      if (args.collection === target) {
        hit = true;
        throw Error("COST_PRIVATE_FAULT");
      }
      return value;
    }) as typeof create;
    try {
      await assert.rejects(
        () => quoteV3Action(p, f.actor, body),
        (error: unknown) =>
          (error as { status: number }).status === 503 && !String(error).includes("PRIVATE"),
      );
      assert.equal(hit, true);
    } finally {
      p.db.updateOne = update;
      p.db.create = create;
    }
    assert.deepEqual(await databaseFingerprints(db), before, target + " must fully roll back");
  }
  const results = await Promise.all([
    quoteV3Action(p, f.actor, body),
    quoteV3Action(p, f.actor, structuredClone(body)),
  ]);
  const submitted = results.find((r) => !r.duplicate)!;
  assert.ok(submitted);
  assert.deepEqual(
    results.find((r) => r.duplicate),
    { ...submitted, duplicate: true },
  );
  const q = (await x.row())!;
  assert.equal(q.status, "draft");
  assert.equal(q.reviewStatus, "pending");
  assert.equal(q.reviewReason, null);
  assert.equal(q.reviewedBy, null);
  assert.equal(q.reviewedAt, null);
  assert.ok(q.updatedAt > body.expectedQuoteUpdatedAt);
  assert.equal(JSON.stringify(validateQuoteV3Stored(q)), publicBefore);
  const afterCase = await p.findByID({ collection: "service-cases", id: c.id, depth: 0 });
  assert.equal(afterCase.revision, c.revision + 1);
  for (const key of ["stage", "latestQuote", "acceptedQuote"] as const)
    assert.deepEqual(afterCase[key], c[key]);
  const event = (await db.query("SELECT * FROM service_events WHERE id=$1", [submitted.eventID]))
    .rows[0];
  assert.equal(event.reason, null);
  assert.deepEqual(event.detail, {
    protocol: "quote-v3",
    quote: x.quote.id,
    quoteRevision: x.quote.revision,
    contractFingerprint: x.quote.contractFingerprint,
    code: "pending",
  });
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int n FROM service_quote_v3_review_proofs WHERE quote_id=$1",
        [x.quote.id],
      )
    ).rows[0].n,
    0,
  );
  const stable = await databaseFingerprints(db);
  await assert.rejects(async () => quoteV3Action(p, f.actor, await x.command()), { status: 409 });
  await assert.rejects(
    () =>
      quoteV3Action(p, f.actor, { ...body, expectedCaseRevision: body.expectedCaseRevision + 1 }),
    { status: 409 },
  );
  for (const action of ["send", "review", "withdraw", "stage"] as const) {
    const target =
      action === "stage"
        ? { stage: "paused", reason: "Private stage marker" }
        : {
            quote: x.quote.id,
            expectedQuoteUpdatedAt: q.updatedAt,
            ...(action === "review"
              ? {
                  decision: "approved",
                  selfReview: false,
                  reason: "PRIVATE_REVIEW_REASON",
                  confirmations: {
                    responsibility: [],
                    priceAdjustment: [],
                    collection: [],
                    unknownCost: [],
                  },
                }
              : {}),
            ...(action === "withdraw" ? { reason: "PRIVATE_WITHDRAW_REASON" } : {}),
          };
    await assert.rejects(
      () =>
        quoteV3Action(p, f.actors.get(f.manager.id)!, {
          protocol: "quote-v3",
          action,
          expectedActorID: f.manager.id,
          caseID: c.id,
          expectedCaseRevision: afterCase.revision,
          operationKey: randomUUID(),
          ...target,
        }),
      { status: 503 },
    );
  }
  assert.deepEqual(await databaseFingerprints(db), stable);
  const visible = JSON.stringify(await businessRead(p, f.operator, c.id));
  for (const marker of [
    "ADJUST_PRIVATE_REASON",
    "COLLECTION_PRIVATE_REASON",
    "COST_ONLY_SECRET",
    "PRIVATE_PARTY_BASIS",
    "unknownCost",
    "costDigest",
    "privateIntentDigest",
    "completeness",
  ])
    assert.equal(visible.includes(marker), false, marker);
  const notices = (rows: typeof before) =>
    rows.filter((r) => /notification|mail_jobs|workflow_events/.test(r.table));
  assert.deepEqual(notices(await databaseFingerprints(db)), notices(before));
  console.log(
    "PASS B08a mixed cost ordinary submit, free collection, four rollbacks/same-key once, immutable contract, safe event/read/helper, no notices/proof or review/send opening",
  );
  return x;
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { relationID } from "../../src/cms/access";
import { validateQuoteV3Stored } from "../../src/lib/quote-v3-contract";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { businessRead } from "../../src/server/business/service";
import { databaseFingerprints } from "./database-fingerprints";
import { quoteDecisionFixture } from "./quote-decision-fixture";

export async function quoteDecisionChecks(p: Payload, db: pg.Client) {
  const x = await quoteDecisionFixture(p);
  assert.equal((await x.row())!.reviewStatus, "pending");
  const body = await x.decision();
  const before = await databaseFingerprints(db);
  const failures: unknown[] = [];
  async function check(name: string, run: () => Promise<void>) {
    try {
      await run();
      console.log("PASS B08b", name);
    } catch (error) {
      console.error("FAIL B08b", name, error);
      failures.push(error);
    }
  }
  const deny = async (raw: unknown, status: number, actor = x.manager) => {
    await assert.rejects(() => quoteV3Action(p, actor, raw), { status });
    assert.deepEqual(await databaseFingerprints(db), before);
  };
  await check("fresh native identity, case and quote ETags and foreign targets", async () => {
    await deny(body, 401, { ...x.manager });
    await deny({ ...body, expectedActorID: x.f.operator.id }, 403);
    await deny({ ...body, expectedCaseRevision: body.expectedCaseRevision - 1 }, 409);
    await deny({ ...body, expectedQuoteUpdatedAt: x.f.at(-1) }, 409);
    await deny({ ...body, quote: x.f.foreignCase.quote.id }, 404);
    await deny({ ...body, caseID: x.f.foreignCase.c.id }, 404);
    const outsider = x.f.actors.get(x.f.foreignManager.id)!;
    await deny({ ...body, expectedActorID: x.f.foreignManager.id }, 404, outsider);
  });
  await check("ordinary reviewer denied before private material", async () => {
    await deny(await x.decision(x.f.actor), 403, x.f.actor);
  });
  await check("non-author cannot claim an administrator self-review exception", async () => {
    await deny({ ...body, selfReview: true }, 403);
  });
  await check("administrator author must explicitly confirm self-review", async () => {
    const admin = x.f.actors.get(x.f.admin.id)!;
    await deny(await x.decision(admin), 403, admin);
  });
  for (const key of ["responsibility", "priceAdjustment", "collection", "unknownCost"] as const)
    await check("approval requires exact " + key + " set", async () => {
      const raw = structuredClone(body);
      raw.confirmations[key] = [];
      await deny(raw, 409);
      raw.confirmations[key] = [...x.required[key], randomUUID()];
      await deny(raw, 409);
    });
  await check("strict wire duplicate IDs and missing administrator reason", async () => {
    await deny({ ...body, required: x.required }, 400);
    await deny({ ...body, reviewedBy: x.f.admin.id }, 400);
    const duplicate = structuredClone(body);
    duplicate.confirmations.responsibility.push(duplicate.confirmations.responsibility[0]);
    await deny(duplicate, 400);
    const admin = x.f.actors.get(x.f.admin.id)!;
    const self = { ...(await x.decision(admin)), selfReview: true, reason: "\u200b" };
    await deny(self, 400, admin);
  });
  await check("valid known/unknown/free/collection approval is atomic and private", async () => {
    const c = await p.findByID({ collection: "service-cases", id: body.caseID, depth: 0 });
    const results = await Promise.all([
      quoteV3Action(p, x.manager, body),
      quoteV3Action(p, x.manager, structuredClone(body)),
    ]);
    const result = results.find((value) => !value.duplicate);
    assert.ok(result);
    assert.deepEqual(
      results.find((value) => value.duplicate),
      { ...result, duplicate: true },
    );
    const row = (await x.row())!;
    assert.equal(row.status, "draft");
    assert.equal(row.reviewStatus, "approved");
    assert.equal(relationID(row.reviewedBy), x.f.manager.id);
    assert.equal(row.reviewReason, null);
    assert.ok(row.updatedAt > body.expectedQuoteUpdatedAt);
    assert.deepEqual(validateQuoteV3Stored(row), x.quote);
    const after = await p.findByID({ collection: "service-cases", id: body.caseID, depth: 0 });
    assert.equal(after.revision, c.revision + 1);
    for (const key of ["stage", "latestQuote", "acceptedQuote"] as const)
      assert.deepEqual(after[key], c[key]);
    const event = (await db.query("SELECT * FROM service_events WHERE id=$1", [result.eventID]))
      .rows[0];
    assert.equal(event.reason, null);
    assert.equal(event.created_at.toISOString(), row.reviewedAt);
    assert.deepEqual(event.detail, {
      protocol: "quote-v3",
      quote: x.quote.id,
      quoteRevision: x.quote.revision,
      contractFingerprint: x.quote.contractFingerprint,
      code: "approved",
    });
    const proofs = (
      await db.query("SELECT * FROM service_quote_v3_review_proofs WHERE quote_id=$1", [x.quote.id])
    ).rows;
    assert.equal(proofs.length, 1);
    assert.equal(proofs[0].review_event_id, result.eventID);
    assert.equal(proofs[0].reviewer_id, x.f.manager.id);
    assert.equal(proofs[0].record.reason, body.reason);
    assert.deepEqual(proofs[0].record.required, x.required);
    assert.deepEqual(proofs[0].record.confirmed, x.required);
    assert.match(proofs[0].record.signature, /^[a-f0-9]{64}$/);
    const publicRead = JSON.stringify(await businessRead(p, x.f.operator, c.id));
    assert.doesNotMatch(
      JSON.stringify(result) + publicRead,
      /REVIEW_PRIVATE_RAW_REASON|ADJUST_PRIVATE|COLLECTION_PRIVATE|BENEFICIARY_PRIVATE|costDigest|unknownCost/,
    );
    const allowed = new Set([
      "service_quotes",
      "service_cases",
      "service_events",
      "service_quote_v3_review_proofs",
      "service_quote_v3_receipts",
    ]);
    assert.deepEqual(
      (await databaseFingerprints(db)).filter((r) => !allowed.has(r.table)),
      before.filter((r) => !allowed.has(r.table)),
      "no notification, mail, workflow or other table writes",
    );
    const stable = await databaseFingerprints(db);
    assert.deepEqual(await quoteV3Action(p, x.manager, structuredClone(body)), {
      ...result,
      duplicate: true,
    });
    await assert.rejects(async () => quoteV3Action(p, x.manager, await x.decision()), {
      status: 409,
    });
    await assert.rejects(
      () => quoteV3Action(p, x.manager, { ...body, reason: "changed private reason" }),
      { status: 409 },
    );
    assert.deepEqual(await databaseFingerprints(db), stable);
  });
  if (failures.length) throw new AggregateError(failures, "B08b review behavior checks failed");
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { businessRead } from "../../src/server/business/service";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteLifecycleAuthority(p: Payload, db: pg.Client) {
  const x = await quoteLifecycleFixture(p);
  const body = await x.send();
  const stable = await databaseFingerprints(db);
  const deny = async (value: unknown, status: number, actor = x.f.actor) => {
    await assert.rejects(() => quoteV3Action(p, actor, value), { status });
    assert.deepEqual(await databaseFingerprints(db), stable);
  };
  await deny(body, 401, { ...x.f.actor });
  await deny({ ...body, expectedActorID: x.f.manager.id }, 403);
  await deny({ ...body, expectedCaseRevision: body.expectedCaseRevision - 1 }, 409);
  await deny({ ...body, expectedQuoteUpdatedAt: x.f.at(-1) }, 409);
  await deny({ ...body, quote: x.f.foreignCase.quote.id }, 404);
  await deny({ ...body, caseID: x.f.foreignCase.c.id }, 404);
  await deny({ ...body, expectedActorID: x.f.other.id }, 404, x.f.actors.get(x.f.other.id)!);
  await deny({ ...body, confirmations: x.required }, 400);
  await deny({ ...body, costVersionID: null }, 400);
  await deny({ ...body, selfReview: true }, 400);
  const stage = await x.stage();
  for (const target of ["arrange", "scheduled", "in-service", "completed", "aftercare"])
    await deny({ ...stage, stage: target }, 400);
  await deny({ ...stage, reason: "\u200b" }, 400);
  const other = await p.findByID({ collection: "service-cases", id: x.f.neighbor.c.id, depth: 0 });
  await deny(
    {
      ...stage,
      expectedActorID: x.f.manager.id,
      caseID: other.id,
      expectedCaseRevision: other.revision,
    },
    409,
    x.manager,
  );
  console.log(
    "PASS B09 current native identity, case/quote ETags, foreign targets, strict wire and old-only stage refuse with zero rows",
  );
  const sent = await quoteV3Action(p, x.f.actor, body);
  const after = await databaseFingerprints(db);
  await assert.rejects(() => quoteV3Action(p, x.f.actor, { ...body, operationKey: randomUUID() }), {
    status: 409,
  });
  await assert.rejects(
    async () =>
      quoteV3Action(p, x.f.actor, { ...(await x.withdraw()), operationKey: body.operationKey }),
    { status: 409 },
  );
  await assert.rejects(
    async () =>
      quoteV3Action(p, x.f.actor, { ...(await x.stage()), operationKey: body.operationKey }),
    { status: 409 },
  );
  assert.deepEqual(await databaseFingerprints(db), after);
  assert.deepEqual(await quoteV3Action(p, x.f.actor, body), { ...sent, duplicate: true });
  const visible = JSON.stringify(await businessRead(p, x.f.operator, x.saved.case));
  for (const marker of [
    "PRIVATE",
    "COST_ONLY",
    "unknownCost",
    "costDigest",
    "privateIntentDigest",
    "completeness",
  ])
    assert.equal(visible.includes(marker), false, marker);
  await p.update({
    collection: "inquiries",
    user: x.f.admin,
    id: x.f.own.inquiry.id,
    data: { owner: x.f.other.id },
  });
  const revoked = await databaseFingerprints(db);
  const find = p.db.findOne.bind(p.db);
  let protectedReads = 0;
  p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
    if (
      [
        "service-quote-v3-receipts",
        "service-quote-v3-review-proofs",
        "service-quote-cost-snapshots",
        "catalog-cost-versions",
      ].includes(args.collection)
    )
      protectedReads++;
    return find(args);
  }) as typeof find;
  try {
    await assert.rejects(() => quoteV3Action(p, x.f.actor, body), { status: 404 });
    assert.equal(protectedReads, 0);
  } finally {
    p.db.findOne = find;
  }
  assert.deepEqual(await databaseFingerprints(db), revoked);
  console.log(
    "PASS B09 cross-action keys refuse409, ordinary projection has no private markers, current scope revocation denies before receipt/private reads",
  );
}

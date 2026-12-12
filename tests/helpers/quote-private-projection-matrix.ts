import assert from "node:assert/strict";
import type { Payload } from "payload";
import type pg from "pg";
import { randomUUID } from "node:crypto";
import { readQuoteV3Private } from "../../src/server/business/quote-v3-projection";
import { quoteV3Record } from "../../src/lib/quote-v3-contract";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import { quoteCatalogContext } from "../../src/server/business/quote-v3-catalog";
import {
  readQuoteV3PrivateMaterial,
  verifyQuoteV3ReviewProof,
} from "../../src/server/business/quote-v3-revalidate";
import { businessTransaction } from "../../src/server/business/service";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { privateCostFixture } from "./quote-private-projection-checks";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { observePrivateReads } from "./quote-private-read-observer";
import { databaseFingerprints } from "./database-fingerprints";

export async function quotePrivateProjectionMatrix(p: Payload, db: pg.Client) {
  const x = await privateCostFixture(p, false, 30);
  const body = await x.query();
  const before = await databaseFingerprints(db);
  const watch = observePrivateReads(p);
  try {
    const result = quoteV3Record(await readQuoteV3Private(p, x.manager, body));
    assert.ok(Array.isArray(result.costs));
    assert.equal(result.costs.length, 30);
    assert.deepEqual(result.estimate, {
      completeness: "complete",
      label: "预计成本",
      totalCostMinor: 50100,
      totalMarginMinor: 549900,
    });
    watch.assertSingleOwnedRead();
    assert.ok(watch.queries <= 70, "30 lines stay within bounded private SQL");
    const queries = watch.queries;
    for (const [actor, input, status] of [
      [x.f.actor, { ...body, expectedActorID: x.f.operator.id }, 403],
      [{ ...x.manager }, body, 401],
      [x.manager, { ...body, expectedCaseRevision: body.expectedCaseRevision - 1 }, 409],
      [x.manager, { ...body, quote: x.f.foreignCase.quote.id }, 404],
      [x.manager, { ...body, quote: x.f.own.quote.id }, 404],
      [x.manager, { ...body, caseID: x.f.foreignCase.c.id }, 404],
      [x.manager, { ...body, caseID: 2147483647 }, 404],
      [x.manager, { ...body, expectedActorID: x.f.admin.id }, 403],
      [x.manager, { ...body, teamID: x.f.team.id }, 400],
    ] as const) {
      await assert.rejects(() => readQuoteV3Private(p, actor, input), { status });
      assert.equal(watch.queries, queries, "denial precedes private queries/counts");
    }
    await assert.rejects(
      () => businessTransaction(p, () => readQuoteV3Private(p, x.manager, body)),
      { status: 503 },
    );
    assert.equal(watch.queries, queries);
  } finally {
    watch.restore();
  }
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS B10b actual private SQL: 30 lines, one readonly request/backend/four locks, denials before private queries, no nesting, zero writes",
  );

  const h = await quoteLifecycleFixture(p, true);
  await quoteV3Action(p, h.f.actor, await h.send());
  const query = {
    expectedActorID: h.f.manager.id,
    caseID: h.saved.case,
    quote: h.quote.id,
    expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: h.saved.case }))
      .revision,
  };
  const frozen = await readQuoteV3Private(p, h.manager, query);
  await h.f.retirePrice(h.f.price);
  await p.update({
    collection: "catalog-cost-versions",
    id: h.cost!.id,
    context: { versionStorageToken },
    data: {
      state: "retired",
      revision: h.cost!.revision + 1,
      retireReason: "PRIVATE_HISTORY_RETIRE",
    },
  });
  await providerCapabilityCommand(p, h.manager, {
    action: "pause",
    operationKey: randomUUID(),
    expectedActorID: h.f.manager.id,
    teamID: h.f.team.id,
    expectedRevision: h.f.capability.revision,
    id: h.f.capability.id,
    reason: "Fictional pause after sent",
  });
  await p.updateGlobal({
    slug: "public-company-settings",
    user: h.f.admin,
    data: { companyName: "CHANGED_AFTER_PRIVATE_FREEZE" },
  });
  const retired = await databaseFingerprints(db);
  assert.deepEqual(await readQuoteV3Private(p, h.manager, query), frozen);
  await quoteV3Transaction(
    p,
    async (req) => {
      const scope = await quoteCatalogContext(
        p,
        h.f.actor,
        { ...query, expectedActorID: h.f.operator.id },
        req,
      );
      await assert.rejects(() => readQuoteV3PrivateMaterial(p, h.f.actor, req, scope, h.quote.id), {
        status: 403,
      });
      assert.equal(await verifyQuoteV3ReviewProof(p, h.f.actor, req, scope, h.quote.id), undefined);
    },
    { readOnly: true },
  );
  assert.deepEqual(await databaseFingerprints(db), retired);
  console.log(
    "PASS B10b frozen private history survives retire/pause/rename; material manager-only, ordinary proof verification void",
  );
}

import assert from "node:assert/strict";
import { mock } from "node:test";
import type { Payload } from "payload";
import type pg from "pg";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { validateQuoteV3Stored } from "../../src/lib/quote-v3-contract";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteLifecycleEligibility(p: Payload, db: pg.Client) {
  for (const kind of ["price", "capability", "collection", "cost", "expiry"] as const) {
    const x = await quoteLifecycleFixture(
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
    const body = await x.send();
    const before = await databaseFingerprints(db);
    if (kind === "expiry") mock.timers.enable({ apis: ["Date"], now: Date.now() + 120000 });
    try {
      await assert.rejects(
        () => quoteV3Action(p, x.f.actor, body),
        (error: unknown) => {
          assert.equal((error as { status: number }).status, 409);
          assert.doesNotMatch(
            String(error),
            /PRIVATE|COST_ONLY|unknownCost|costDigest|completeness|成本/,
          );
          return true;
        },
      );
      assert.deepEqual(await databaseFingerprints(db), before);
      assert.deepEqual(validateQuoteV3Stored(await x.row()), x.quote);
      assert.equal((await x.row())!.status, "draft");
      await quoteV3Action(p, x.f.actor, await x.withdraw());
      assert.equal((await x.row())!.status, "withdrawn");
      assert.deepEqual(validateQuoteV3Stored(await x.row()), x.quote);
    } finally {
      if (kind === "expiry") mock.timers.reset();
    }
    console.log(
      "PASS B09 changed original " +
        kind +
        " refuses send409 with zero rows/no B substitution; explicit withdrawal remains possible",
    );
  }
}

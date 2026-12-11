import assert from "node:assert/strict";
import { mock } from "node:test";
import type { Payload } from "payload";
import type pg from "pg";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import {
  quoteCatalogOptions,
  quoteCatalogContext,
} from "../../src/server/business/quote-v3-catalog";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import { revalidateQuoteV3Review } from "../../src/server/business/quote-v3-revalidate";
import { quoteSubmissionFixture } from "./quote-submission-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteSubmissionEligibility(p: Payload, db: pg.Client) {
  for (const kind of ["price", "capability", "collection", "cost", "company"] as const) {
    const x = await quoteSubmissionFixture(p, kind === "collection" || kind === "cost");
    const { f } = x;
    if (kind === "price") {
      await f.retirePrice(f.price);
      await f.createPrice({ baseMinor: 22222 });
    } else if (kind === "capability") {
      await p.update({
        collection: "provider-capabilities",
        id: f.capability.id,
        context: { capabilityWriteToken },
        data: {
          revision: f.capability.revision + 1,
          checkedAt: new Date().toISOString(),
          qualificationBasis: "CHANGED_PRIVATE_QUALIFICATION",
        },
      });
      const options = await quoteCatalogOptions(p, f.actor, {
        ...f.query,
        expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: x.saved.case }))
          .revision,
      });
      assert.ok(
        options.capabilities.some((c) => c.id === f.capability.id),
        "still eligible must not erase the changed original semantics",
      );
    } else if (kind === "collection") {
      await p.updateGlobal({
        slug: "public-company-settings",
        user: f.admin,
        data: { allowQuoteCollection: false },
      });
    } else if (kind === "company") {
      await p.updateGlobal({
        slug: "public-company-settings",
        user: f.admin,
        data: { companyName: "Fictional newly renamed HUA" },
      });
    } else {
      await p.update({
        collection: "catalog-cost-versions",
        id: x.cost!.id,
        context: { versionStorageToken },
        data: {
          state: "retired",
          revision: x.cost!.revision + 1,
          retireReason: "COST_ONLY_PRIVATE_RETIREMENT",
        },
      });
    }
    const before = await databaseFingerprints(db);
    const command = await x.command();
    await assert.rejects(
      () => quoteV3Action(p, f.actor, command),
      (error: unknown) => {
        assert.equal((error as { status: number }).status, 409);
        assert.doesNotMatch(
          String(error),
          /COST_ONLY|PRIVATE|unknownCost|costDigest|completeness|成本/,
        );
        return true;
      },
    );
    assert.deepEqual(
      await databaseFingerprints(db),
      before,
      kind + " must refuse with zero writes",
    );
    assert.equal((await x.row())!.reviewStatus ?? null, null);
    console.log(
      "PASS B08a current original " +
        kind +
        " changes refuse409, retain original contract and zero writes",
    );
  }
  const templated = await quoteSubmissionFixture(p, false, undefined, true);
  await p.updateGlobal({
    slug: "quote-template-settings",
    user: templated.f.admin,
    data: {
      templates: [
        {
          category: "arrival",
          enabled: false,
          included: "New current text",
          excluded: "New exclusion",
          terms: "New terms",
        },
      ],
    },
  });
  await quoteV3Action(p, templated.f.actor, await templated.command());
  assert.equal((await templated.row())!.contractFingerprint, templated.quote.contractFingerprint);
  assert.equal((await templated.row())!.terms, templated.quote.terms);
  console.log(
    "PASS B08a frozen template terms remain unchanged and can submit after current template edits/disable",
  );
  const x = await quoteSubmissionFixture(p, false, new Date(Date.now() + 60000).toISOString());
  const command = await x.command();
  const before = await databaseFingerprints(db);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 120000 });
  try {
    await assert.rejects(() => quoteV3Action(p, x.f.actor, command), { status: 409 });
    assert.deepEqual(await databaseFingerprints(db), before);
  } finally {
    mock.timers.reset();
  }

  const known = await quoteSubmissionFixture(p, true);
  const cost = (
    await db.query(
      "SELECT id,snapshot FROM service_quote_cost_snapshots WHERE quote_id=$1 AND cost_version_id IS NOT NULL",
      [known.quote.id],
    )
  ).rows[0];
  const corrupt = {
    ...cost.snapshot,
    unitCostMinor: cost.snapshot.unitCostMinor + 1,
    lineCostMinor: (cost.snapshot.unitCostMinor + 1) * known.quote.lines[1].quantity,
  };
  await assert.rejects(
    () =>
      db.query("UPDATE service_quote_cost_snapshots SET snapshot=$1 WHERE id=$2", [
        corrupt,
        cost.id,
      ]),
    (e: unknown) => (e as { code: string }).code === "23514",
  );
  async function setSnapshot(value: unknown) {
    await db.query(
      "ALTER TABLE service_quote_cost_snapshots DISABLE TRIGGER quote_v3_cost_history",
    );
    try {
      await db.query("UPDATE service_quote_cost_snapshots SET snapshot=$1 WHERE id=$2", [
        value,
        cost.id,
      ]);
    } finally {
      await db.query(
        "ALTER TABLE service_quote_cost_snapshots ENABLE TRIGGER quote_v3_cost_history",
      );
    }
  }
  try {
    await setSnapshot(corrupt);
    const poisoned = await databaseFingerprints(db);
    await assert.rejects(
      () =>
        quoteV3Transaction(p, async (req) => {
          const command = await known.command();
          const scope = await quoteCatalogContext(p, known.f.actor, command, req, true);
          return revalidateQuoteV3Review(
            p,
            known.f.actor,
            req,
            scope,
            known.quote.id,
            command.expectedQuoteUpdatedAt,
            command.operationKey,
          );
        }),
      (e: unknown) => {
        assert.equal((e as { status: number }).status, 503);
        assert.doesNotMatch(String(e), /PRIVATE|cost|成本|unknownCost|completeness/i);
        return true;
      },
    );
    await assert.rejects(
      async () => quoteV3Action(p, known.f.actor, await known.command()),
      (e: unknown) => {
        assert.equal((e as { status: number }).status, 503);
        assert.doesNotMatch(String(e), /PRIVATE|cost|成本/);
        return true;
      },
    );
    assert.deepEqual(await databaseFingerprints(db), poisoned);
  } finally {
    await setSnapshot(cost.snapshot);
  }
  console.log(
    "PASS B08a expired draft409 and immutable/private cost integrity503 stay closed with generic errors at action and ordinary helper boundaries; fixture corruption restored",
  );
  const transferred = await quoteSubmissionFixture(p, true);
  await p.update({
    collection: "inquiries",
    id: transferred.f.own.inquiry.id,
    user: transferred.f.admin,
    data: { team: transferred.f.foreign.id, owner: transferred.f.foreignOperator.id },
  });
  const definition = (
    await db.query(
      "SELECT pg_get_functiondef('quote_v3_evidence_state(integer)'::regprocedure) definition",
    )
  ).rows[0].definition;
  try {
    await db.query(
      "CREATE OR REPLACE FUNCTION quote_v3_evidence_state(target integer) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$BEGIN RAISE EXCEPTION 'PRIVATE_STATE_WAS_READ'; END$$",
    );
    const before = await databaseFingerprints(db);
    const actor = transferred.f.actors.get(transferred.f.foreignManager.id)!;
    await assert.rejects(async () => quoteV3Action(p, actor, await transferred.command(actor)), {
      status: 409,
    });
    assert.deepEqual(await databaseFingerprints(db), before);
  } finally {
    await db.query(definition);
  }
  console.log(
    "PASS B08a transferred-case current team mismatch refuses before private cost state function is evaluated",
  );
}

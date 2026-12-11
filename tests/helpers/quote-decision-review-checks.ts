import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { sql } from "@payloadcms/db-postgres";
import { quoteV3Integer } from "../../src/lib/quote-v3-contract";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import { quoteCatalogContext } from "../../src/server/business/quote-v3-catalog";
import { verifyQuoteV3ReviewProof } from "../../src/server/business/quote-v3-revalidate";
import { insertQuoteV3Evidence } from "../../src/server/business/quote-v3-evidence-storage";
import { executeSQL } from "../../src/server/db-types";
import { quoteDecisionFixture } from "./quote-decision-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteDecisionReviewChecks(p: Payload, db: pg.Client) {
  const failures: unknown[] = [];
  async function check(name: string, run: () => Promise<void>) {
    try {
      await run();
      console.log("PASS B08b review", name);
    } catch (error) {
      failures.push(error);
      console.error("FAIL B08b review", name, error);
    }
  }
  const x = await quoteDecisionFixture(p);
  const body = await x.decision();
  const result = await quoteV3Action(p, x.manager, body);
  const original = (
    await db.query("SELECT * FROM service_quote_v3_review_proofs WHERE review_event_id=$1", [
      result.eventID,
    ])
  ).rows[0];
  const at = (await x.row())!.reviewedAt!;
  // Supported trusted B04 storage can append a distinct event/proof with the same metadata tuple.
  // SQL bindings remain enforced; copied old signature is not valid for the new event.
  await quoteV3Transaction(p, async (req) => {
    const e = await p.db.create({
      collection: "service-events",
      req,
      data: {
        serviceCase: x.saved.case,
        action: "review",
        actor: x.f.manager.id,
        reason: null,
        dedupe: `quote-v3:staff:${x.f.manager.id}:${randomUUID()}`,
        createdAt: at,
        updatedAt: at,
        detail: {
          protocol: "quote-v3",
          quote: x.quote.id,
          quoteRevision: x.quote.revision,
          contractFingerprint: x.quote.contractFingerprint,
          code: "approved",
        },
      },
    });
    await insertQuoteV3Evidence(p, req, "review", {
      quote: x.quote.id,
      reviewEvent: quoteV3Integer(2147483647)(e.id),
      reviewer: x.f.manager.id,
      record: original.record,
    });
  });
  const before = await databaseFingerprints(db);
  await check(
    "ambiguous proof denies ordinary verification AND original-key recovery",
    async () => {
      await assert.rejects(
        () =>
          quoteV3Transaction(
            p,
            async (req) => {
              const c = await p.findByID({ collection: "service-cases", id: x.saved.case, req });
              const scope = await quoteCatalogContext(
                p,
                x.f.actor,
                {
                  expectedActorID: x.f.operator.id,
                  caseID: c.id,
                  expectedCaseRevision: c.revision,
                },
                req,
              );
              return verifyQuoteV3ReviewProof(p, x.f.actor, req, scope, x.quote.id);
            },
            { readOnly: true },
          ),
        { status: 503 },
      );
      await assert.rejects(() => quoteV3Action(p, x.manager, body), { status: 503 });
      assert.deepEqual(await databaseFingerprints(db), before);
    },
  );

  const y = await quoteDecisionFixture(p);
  const rejected = await y.decision(y.manager, "rejected");
  const saved = await quoteV3Action(p, y.manager, rejected);
  const row = (await y.row())!;
  const writeMetadata = async (data: Record<string, unknown>) =>
    quoteV3Transaction(p, async (req) => {
      await executeSQL(
        p,
        (await req.transactionID)!,
        sql`SELECT set_config('hua.quote_v3_write','on',true)`,
      );
      await p.db.updateOne({ collection: "service-quotes", id: y.quote.id, req, data });
    });
  await writeMetadata({
    status: "draft",
    reviewStatus: "pending",
    reviewedBy: null,
    reviewedAt: null,
    reviewReason: null,
    updatedAt: new Date(Math.max(Date.now(), Date.parse(row.updatedAt) + 1)).toISOString(),
  });
  const regressed = await databaseFingerprints(db);
  const start = failures.length;
  await check(
    "matched review receipt with regressed metadata is unavailable503, not conflict409",
    async () => {
      await assert.rejects(() => quoteV3Action(p, y.manager, rejected), { status: 503 });
      assert.deepEqual(await databaseFingerprints(db), regressed);
    },
  );
  await check(
    "existing immutable rejection proof blocks another decision after metadata rollback",
    async () => {
      await assert.rejects(async () => quoteV3Action(p, y.manager, await y.decision()), {
        status: 503,
      });
      assert.deepEqual(await databaseFingerprints(db), regressed);
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int n FROM service_quote_v3_review_proofs WHERE quote_id=$1",
            [y.quote.id],
          )
        ).rows[0].n,
        1,
      );
    },
  );
  await writeMetadata({
    status: "draft",
    reviewStatus: null,
    reviewedBy: null,
    reviewedAt: null,
    reviewReason: null,
    updatedAt: new Date().toISOString(),
  });
  const rewound = await databaseFingerprints(db);
  await check(
    "existing immutable proof also blocks a fresh submission after full metadata rewind",
    async () => {
      await assert.rejects(async () => quoteV3Action(p, y.f.actor, await y.command()), {
        status: 503,
      });
      assert.deepEqual(await databaseFingerprints(db), rewound);
    },
  );
  if (failures.length === start) {
    await writeMetadata({
      status: row.status,
      reviewStatus: row.reviewStatus,
      reviewedBy: y.f.manager.id,
      reviewedAt: row.reviewedAt,
      reviewReason: null,
      updatedAt: row.updatedAt,
    });
    assert.deepEqual(await quoteV3Action(p, y.manager, rejected), { ...saved, duplicate: true });
    console.log(
      "PASS B08b review original result recovers after explicit fixture metadata repair without new decision",
    );
  }
  if (failures.length) throw new AggregateError(failures, "B08b review regressions");
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import type { ServiceQuote } from "../../payload-types";
import { quoteContractFingerprintV3 } from "../../src/lib/quote-v3-contract";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { resolveQuoteCatalogInTransaction } from "../../src/server/business/quote-v3-catalog";
import {
  reserveQuoteV3ID,
  insertQuoteV3Stored,
  insertQuoteV3CatalogLinks,
} from "../../src/server/business/quote-v3-storage";
import { insertQuoteV3Costs } from "../../src/server/business/quote-v3-cost-storage";
import { quoteCommandFixture } from "./quote-command-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteSubmissionFromPrice(p: Payload, db: pg.Client) {
  const f = await quoteCommandFixture(p);
  await f.retirePrice(f.price);
  const price = await f.createPrice({
    baseMinor: 10000,
    priceMode: "from",
    priceConditions: "Explicit scope check before selecting the final price",
  });
  const body = structuredClone(f.intent);
  body.quote.lines[0].priceID = price.id;
  body.quote.lines[0].adjustment = {
    unitMinor: 10000,
    reason: "PRIVATE_EXPLICIT_FROM_SELECTION",
    customerNote: "The final selected price equals the catalogue base",
  };
  body.quote.lines[0].conditionsAcknowledgement = "Scope checked; final price explicitly selected";
  // A real B03/B04 trusted stored draft, with current references and valid public/private hashes.
  // No trigger bypass, fabricated IDs or mutation of an immutable saved contract.
  const quote = await quoteV3Transaction(p, async (req) => {
    const result = await resolveQuoteCatalogInTransaction(p, f.actor, body, req);
    assert.equal(result.quote.lines[0].priceSnapshot.baseMinor, 10000);
    assert.equal(result.quote.lines[0].unitMinor, 10000);
    result.quote.lines[0].adjustment = null;
    result.lines[0].reference.adjustmentReason = null;
    const root = { ...result.quote, id: await reserveQuoteV3ID(p, req), revision: 2 };
    const stored = { ...root, contractFingerprint: quoteContractFingerprintV3(root) };
    const bundle = { quote: stored, teamID: result.teamID, lines: result.lines };
    await insertQuoteV3Stored(p, req, stored, {
      createdBy: f.operator.id,
      dedupe: randomUUID(),
    });
    await insertQuoteV3CatalogLinks(p, req, bundle);
    await insertQuoteV3Costs(p, req, bundle);
    return stored;
  });
  async function command(id: number) {
    const row = await p.db.findOne<ServiceQuote>({
      collection: "service-quotes",
      where: { id: { equals: id } },
    });
    assert.ok(row);
    return {
      protocol: "quote-v3" as const,
      action: "submit-review" as const,
      expectedActorID: f.operator.id,
      caseID: f.own.c.id,
      expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: f.own.c.id }))
        .revision,
      operationKey: randomUUID(),
      quote: id,
      expectedQuoteUpdatedAt: row.updatedAt,
    };
  }
  const before = await databaseFingerprints(db);
  await assert.rejects(async () => quoteV3Action(p, f.actor, await command(quote.id)), {
    status: 409,
  });
  assert.deepEqual(await databaseFingerprints(db), before);
  const missing = structuredClone(body);
  missing.quote.lines[0].adjustment = null;
  await assert.rejects(() => quoteV3Action(p, f.actor, missing), { status: 409 });
  assert.deepEqual(await databaseFingerprints(db), before);
  const saved = await quoteV3Action(p, f.actor, body);
  assert.ok(saved.quote);
  await quoteV3Action(p, f.actor, await command(saved.quote));
  assert.equal(
    (await db.query("SELECT review_status FROM service_quotes WHERE id=$1", [saved.quote])).rows[0]
      .review_status,
    "pending",
  );
  console.log(
    "PASS B08a from-price trusted draft without explicit final selection refuses409 with zero writes; creation shares rule and explicit base-price selection submits",
  );
}

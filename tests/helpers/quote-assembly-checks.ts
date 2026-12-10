import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { quoteOptionsFixture } from "./quote-options-fixture";
import { parseQuoteV3Create } from "../../src/lib/quote-v3-input";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import { resolveQuoteCatalogInTransaction } from "../../src/server/business/quote-v3-catalog";
import { quoteContractFingerprintV3, validateQuoteV3Stored } from "../../src/lib/quote-v3-contract";
import { validateQuoteV3PrivateBundle } from "../../src/lib/quote-v3-protocol";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteAssemblyChecks(p: Payload, db: pg.Client) {
  const f = await quoteOptionsFixture(p);
  const party = (kind: "company" | "staff", id?: number) => ({
    kind,
    ...(id ? { id } : {}),
    basisRef: "PRIVATE_PARTY_BASIS",
    duty: "Explicit public duty",
  });
  const intent = parseQuoteV3Create(
    {
      protocol: "quote-v3",
      action: "quote",
      expectedActorID: f.operator.id,
      caseID: f.own.c.id,
      expectedCaseRevision: f.own.c.revision,
      operationKey: randomUUID(),
      quote: {
        title: "Fictional assembled contract",
        scope: "Explicit scope",
        included: "Explicit included",
        excluded: "No outcome guarantee",
        terms: "Explicit terms",
        currency: "CNY",
        expiresAt: f.at(48),
        termsSource: { kind: "manual", note: "Explicit terms source" },
        lines: [
          {
            clientLineKey: randomUUID(),
            label: "Fictional coordination",
            quantity: 2,
            productKey: f.query.productKey,
            actionCode: f.query.actionCode,
            unit: "per-action",
            priceID: f.price.id,
            capabilityID: f.capability.id,
            serviceWindow: {
              city: "shanghai",
              language: "en",
              startsAt: f.at(24),
              endsAt: f.at(25),
            },
            fulfillment: "direct",
            responsibility: {
              execution: party("staff", f.operator.id),
              undertaking: party("company"),
              contracting: party("company"),
              payee: party("company"),
              aftercare: party("company"),
              huaCommitment: {
                ...party("company"),
                limitations: "No professional outcome promise",
              },
            },
            paymentArrangement: {
              kind: "pay-hua",
              thirdPartyFeeNote: "No unstated third-party fee",
              depositNote: "No deposit implied",
              collection: null,
            },
            adjustment: null,
            conditionsAcknowledgement: null,
          },
        ],
      },
    },
    new Date().toISOString(),
  );
  const actor = f.actors.get(f.operator.id)!;
  const resolve = (body: unknown = intent, user = actor) =>
    quoteV3Transaction(p, (req) => resolveQuoteCatalogInTransaction(p, user, body, req));
  const before = await databaseFingerprints(db);
  const sequence = (await db.query("SELECT last_value,is_called FROM service_quotes_id_seq")).rows;
  const result = await resolve();
  assert.equal(result.quote.totalMinor, 20000);
  assert.equal(result.quote.lines[0].unitMinor, 10000);
  assert.equal(result.quote.lines[0].responsibilitySnapshot.execution.name, f.operator.name);
  assert.equal(
    result.quote.lines[0].responsibilitySnapshot.huaCommitment.name,
    "Fictional verified HUA company",
  );
  const execution = result.lines[0].reference.responsibilitySources.execution;
  assert.ok("id" in execution);
  assert.equal(execution.id, f.operator.id);
  assert.equal(result.lines[0].cost.completeness, "unknown");
  assert.equal(result.lines[0].cost.lineCostMinor, null);
  assert.deepEqual(result.lines[0].cost.missing, ["not-selected"]);
  for (const secret of [
    "PRIVATE_PARTY_BASIS",
    "QUALIFICATION_ONLY_SECRET",
    "costVersion",
    "definitionDigest",
    "basisRef",
  ])
    assert.equal(JSON.stringify(result.quote).includes(secret), false);
  const assembled = { ...result.quote, id: 2147483646, revision: 1 };
  const quote = validateQuoteV3Stored({
    ...assembled,
    contractFingerprint: quoteContractFingerprintV3(assembled),
  });
  validateQuoteV3PrivateBundle({ quote, teamID: result.teamID, lines: result.lines });
  await assert.rejects(() => resolveQuoteCatalogInTransaction(p, actor, intent, {} as never), {
    status: 503,
  });
  await assert.rejects(
    () =>
      quoteV3Transaction(p, (req) => resolveQuoteCatalogInTransaction(p, actor, intent, req), {
        readOnly: true,
      }),
    { status: 503 },
  );
  assert.deepEqual(
    await databaseFingerprints(db),
    before,
    "assembly must not write or reserve real quote IDs",
  );
  assert.deepEqual(
    (await db.query("SELECT last_value,is_called FROM service_quotes_id_seq")).rows,
    sequence,
  );
  const { quoteAssemblyHistory } = await import("./quote-assembly-history");
  await quoteAssemblyHistory(f, intent, resolve, result);
  const { quoteAssemblyParties } = await import("./quote-assembly-parties");
  await quoteAssemblyParties(f, intent, resolve, db);
  const { quoteAssemblyCosts } = await import("./quote-assembly-costs");
  await quoteAssemblyCosts(f, intent, resolve, db);
  const { quoteAssemblyReview } = await import("./quote-assembly-review");
  await quoteAssemblyReview(f, intent, resolve, db);
  console.log(
    "PASS B06b complete semantic contract, six explicit responsibilities, private/public split, B02 bundle compatibility and original write req with zero writes",
  );
}

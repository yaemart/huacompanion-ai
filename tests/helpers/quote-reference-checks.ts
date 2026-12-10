import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { parseQuoteV3Create } from "../../src/lib/quote-v3-input";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import {
  resolveQuoteCatalogReferencesInTransaction,
  quoteCatalogContext,
  quoteCatalogCandidates,
} from "../../src/server/business/quote-v3-catalog";
import { parseCatalogVersionOptions } from "../../src/lib/catalog-version-options";
import type { PayloadRequest } from "payload";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import { databaseFingerprints } from "./database-fingerprints";
import type { quoteOptionsFixture } from "./quote-options-fixture";

export async function quoteReferenceChecks(
  f: Awaited<ReturnType<typeof quoteOptionsFixture>>,
  db: pg.Client,
) {
  const p = f.p;
  const party = (kind: "company" | "staff", value?: number) => ({
    kind,
    ...(value ? { id: value } : {}),
    basisRef: "Fictional non-sensitive basis",
    duty: "Fictional explicit responsibility",
  });
  const raw = {
    protocol: "quote-v3",
    action: "quote",
    expectedActorID: f.operator.id,
    caseID: f.own.c.id,
    expectedCaseRevision: f.own.c.revision,
    operationKey: randomUUID(),
    quote: {
      title: "Fictional complete quote",
      scope: "Explicit scope",
      included: "Explicit included",
      excluded: "No outcome promise",
      terms: "Explicit terms",
      currency: "CNY",
      expiresAt: f.at(48),
      termsSource: { kind: "manual", note: "Fictional terms basis" },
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
          serviceWindow: { city: "shanghai", language: "en", startsAt: f.at(24), endsAt: f.at(25) },
          fulfillment: "direct",
          responsibility: {
            execution: party("staff", f.operator.id),
            undertaking: party("company"),
            contracting: party("company"),
            payee: party("company"),
            aftercare: party("company"),
            huaCommitment: { ...party("company"), limitations: "No external outcome promise" },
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
  };
  const intent = parseQuoteV3Create(raw, new Date().toISOString());
  const actor = f.actors.get(f.operator.id)!;
  const resolve = (body: unknown = intent, user = actor) =>
    quoteV3Transaction(p, (req) => resolveQuoteCatalogReferencesInTransaction(p, user, body, req));
  const before = await databaseFingerprints(db);
  const queryFields: Record<string, unknown> = { ...f.query, teamID: f.team.id };
  delete queryFields.caseID;
  delete queryFields.expectedCaseRevision;
  const query = parseCatalogVersionOptions(queryFields);
  let completed!: PayloadRequest;
  await quoteV3Transaction(p, async (req) => {
    completed = req;
    const scope = await quoteCatalogContext(p, actor, intent, req, true);
    assert.equal(Object.isFrozen(scope), true);
    await assert.rejects(() => quoteCatalogCandidates(p, req, { ...scope }, query), {
      status: 503,
    });
    await assert.rejects(() => quoteCatalogCandidates(p, { ...req }, scope, query), {
      status: 503,
    });
    assert.equal((await quoteCatalogCandidates(p, req, scope, query)).price?.id, f.price.id);
  });
  await assert.rejects(
    () => resolveQuoteCatalogReferencesInTransaction(p, actor, intent, completed),
    {
      status: 503,
    },
  );
  await assert.rejects(
    () => resolveQuoteCatalogReferencesInTransaction(p, actor, intent, {} as never),
    {
      status: 503,
    },
  );
  await assert.rejects(
    () =>
      quoteV3Transaction(
        p,
        (req) => resolveQuoteCatalogReferencesInTransaction(p, actor, intent, req),
        {
          readOnly: true,
        },
      ),
    { status: 503 },
  );
  const first = await resolve();
  assert.equal(first.lines[0].price.baseMinor, 10000);
  assert.equal(first.lines[0].scopeRevision, f.price.scopeRevision);
  assert.equal(first.lines[0].reference.priceID, f.price.id);
  assert.equal(first.lines[0].reference.capabilityID, f.capability.id);
  assert.equal(first.lines[0].reference.subjectID, f.operator.id);
  assert.deepEqual(
    await databaseFingerprints(db),
    before,
    "resolution itself must never persist anything",
  );
  assert.equal(JSON.stringify(first).includes("QUALIFICATION_ONLY_SECRET"), false);
  const { quoteOptionsReview } = await import("./quote-options-review");
  await quoteOptionsReview(f, db, intent, first);
  const find = p.find.bind(p);
  let catalogReads = 0;
  p.find = (async (args: Parameters<typeof find>[0]) => {
    if (args.collection.startsWith("catalog-") || args.collection === "provider-capabilities")
      catalogReads++;
    return find(args);
  }) as typeof find;
  try {
    for (const costVersionID of [null, 2147483647]) {
      const privateInput = structuredClone(intent);
      privateInput.quote.lines[0].costVersionID = costVersionID;
      await assert.rejects(() => resolve(privateInput), { status: 403 });
    }
    assert.equal(catalogReads, 0, "ordinary cost input must be rejected before catalog metadata");
  } finally {
    p.find = find;
  }
  const recheck = (expected = first) =>
    quoteV3Transaction(p, (req) =>
      resolveQuoteCatalogReferencesInTransaction(p, actor, intent, req, expected),
    );
  await recheck();
  await p.update({
    collection: "provider-capabilities",
    id: f.capability.id,
    context: { capabilityWriteToken },
    data: { accepting: "paused", revision: 2 },
  });
  await assert.rejects(
    resolve,
    { status: 409 },
    "another eligible capability must not replace the selected original",
  );
  await p.update({
    collection: "provider-capabilities",
    id: f.capability.id,
    context: { capabilityWriteToken },
    data: { accepting: "open", revision: 3, checkedAt: f.at(-0.5) },
  });
  await assert.rejects(
    recheck,
    { status: 409 },
    "requalification must not silently inherit the original contract",
  );
  const requalified = await resolve();
  await p.update({
    collection: "provider-capabilities",
    id: f.capability.id,
    context: { capabilityWriteToken },
    data: { backup: f.alternative.id, revision: 4 },
  });
  await assert.rejects(() => recheck(requalified), { status: 409 });
  const withBackup = await resolve();
  await p.update({
    collection: "provider-capabilities",
    id: f.alternative.id,
    context: { capabilityWriteToken },
    data: { qualificationBasis: "New fictional backup basis", revision: 2 },
  });
  await assert.rejects(
    () => recheck(withBackup),
    { status: 409 },
    "backup semantic changes must affect the selected reference",
  );
  const withNewBackup = await resolve();
  await p.update({
    collection: "provider-capabilities",
    id: f.capability.id,
    context: { capabilityWriteToken },
    data: { staff: f.other.id, revision: 5 },
  });
  await assert.rejects(
    resolve,
    { status: 409 },
    "same capability ID must not change execution subject",
  );
  await p.update({
    collection: "provider-capabilities",
    id: f.capability.id,
    context: { capabilityWriteToken },
    data: { staff: f.operator.id, revision: 6 },
  });
  await recheck(withNewBackup);
  await p.update({
    collection: "staff",
    id: f.operator.id,
    user: f.admin,
    data: { name: "Fictional renamed execution subject" },
  });
  await assert.rejects(
    () => recheck(withNewBackup),
    { status: 409 },
    "source name must remain bound",
  );
  const renamed = await resolve();
  const changedPrice = structuredClone(renamed);
  changedPrice.lines[0].reference.priceDefinitionDigest = "0".repeat(64);
  await assert.rejects(() => recheck(changedPrice), { status: 503 });
  const substituted = structuredClone(intent);
  substituted.quote.lines[0].capabilityID = f.alternative.id;
  substituted.quote.lines[0].responsibility.execution = party("staff", f.other.id) as never;
  await assert.rejects(
    () =>
      quoteV3Transaction(p, (req) =>
        resolveQuoteCatalogReferencesInTransaction(p, actor, substituted, req, renamed),
      ),
    { status: 409 },
  );
  await f.retirePrice(f.price);
  await assert.rejects(resolve, { status: 409 }, "retired original must not be replaced");
  console.log(
    "PASS B06a exact original references, subject and semantic/backup/name binding in owned write req; zero resolution writes",
  );
}

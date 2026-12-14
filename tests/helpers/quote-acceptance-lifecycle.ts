import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import type { ServiceQuote } from "../../payload-types";
import { validateQuoteV3Stored } from "../../src/lib/quote-v3-contract";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { businessRead, customerBusinessRead } from "../../src/server/business/service";
import { readQuoteV3Private } from "../../src/server/business/quote-v3-projection";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { confirmQuoteV3 } from "../../src/server/customer/quote-v3-confirm";
import { authenticateQuoteV3Customer } from "../../src/server/customer/quote-v3-auth";
import { readAccessQuotes } from "../../src/server/customer/business-projection";
import { reportingExport } from "../../src/server/reporting/service";
import { businessCase, businessCustomer, businessGrant } from "./customer-business-fixture";
import { approveSingleUnknownLifecycle, quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { acceptancePrices } from "./quote-acceptance-prices";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteAcceptanceLifecycle(p: Payload, db: pg.Client) {
  const a = await quoteLifecycleFixture(p, false);
  const f = a.f,
    caseID = a.saved.case;
  const revision = async (id: number) =>
    (await p.findByID({ collection: "service-cases", id, depth: 0 })).revision;
  const row = async (id: number) => {
    const value = await p.db.findOne<ServiceQuote>({
      collection: "service-quotes",
      where: { id: { equals: id } },
    });
    assert.ok(value);
    return value;
  };
  async function denied(work: () => Promise<unknown>) {
    const before = await databaseFingerprints(db);
    await assert.rejects(work, { status: 409 });
    assert.deepEqual(await databaseFingerprints(db), before);
  }
  const prices = acceptancePrices(p, f);
  await prices.retire(f.price);
  const priceB = await prices.createReplacement();
  await denied(async () => quoteV3Action(p, f.actor, await a.send()));
  assert.equal((await row(a.quote.id)).status, "draft");
  assert.deepEqual(validateQuoteV3Stored(await row(a.quote.id)), a.quote);

  const next = structuredClone(f.intent);
  next.expectedCaseRevision = await revision(caseID);
  next.operationKey = randomUUID();
  next.quote.lines[0].priceID = priceB.id;
  const { quote: quoteID } = await quoteV3Action(p, f.actor, next);
  assert.ok(quoteID);
  const frozen = validateQuoteV3Stored(await row(quoteID));
  assert.notEqual(frozen.contractFingerprint, a.quote.contractFingerprint);
  assert.equal(frozen.lines[0].unitMinor, 22222);
  assert.equal(frozen.lines[0].priceSnapshot.version, priceB.version);
  const links = await db.query(
    "SELECT quote_id, price_id, capability_id FROM service_quote_catalog_links WHERE quote_id=ANY($1) ORDER BY quote_id",
    [[a.quote.id, quoteID]],
  );
  assert.deepEqual(links.rows, [
    { quote_id: a.quote.id, price_id: f.price.id, capability_id: f.capability.id },
    { quote_id: quoteID, price_id: priceB.id, capability_id: f.capability.id },
  ]);
  const command = async (actorID: number) => ({
    protocol: "quote-v3" as const,
    expectedActorID: actorID,
    caseID,
    quote: quoteID,
    expectedCaseRevision: await revision(caseID),
    expectedQuoteUpdatedAt: (await row(quoteID)).updatedAt,
    operationKey: randomUUID(),
  });
  await denied(async () =>
    quoteV3Action(p, f.actor, { ...(await command(f.operator.id)), action: "send" }),
  );
  await quoteV3Action(p, f.actor, { ...(await command(f.operator.id)), action: "submit-review" });
  const lineID = frozen.lines[0].lineId;
  const review = {
    ...(await command(f.manager.id)),
    action: "review",
    decision: "approved",
    selfReview: false,
    reason: "B15_PRIVATE_UNKNOWN_APPROVAL",
    confirmations: {
      responsibility: [lineID],
      priceAdjustment: [],
      collection: [],
      unknownCost: [lineID],
    },
  };
  await denied(() =>
    quoteV3Action(p, a.manager, {
      ...review,
      confirmations: { ...review.confirmations, unknownCost: [] },
    }),
  );
  await quoteV3Action(p, a.manager, review);
  await quoteV3Action(p, f.actor, { ...(await command(f.operator.id)), action: "send" });

  const other = await businessCase(p, f.admin);
  await p.update({
    collection: "inquiries",
    id: other.inquiry.id,
    user: f.admin,
    data: { team: f.team.id, owner: f.operator.id },
  });
  const otherIntent = {
    ...structuredClone(next),
    caseID: other.c.id,
    expectedCaseRevision: await revision(other.c.id),
    operationKey: randomUUID(),
  };
  const sibling = await approveSingleUnknownLifecycle(p, f, otherIntent);
  await quoteV3Action(p, f.actor, await sibling.send());
  await prices.retire(priceB);
  const catalogEvents = await db.query(
    "SELECT price_id, action FROM catalog_version_events WHERE price_id=ANY($1) ORDER BY id",
    [[f.price.id, priceB.id]],
  );
  assert.deepEqual(
    catalogEvents.rows,
    [
      { price_id: f.price.id, action: "retire" },
      ...["create-draft", "submit", "approve", "retire"].map((action) => ({
        price_id: priceB.id,
        action,
      })),
    ],
    "both retirements and the new price must have durable catalog command receipts",
  );
  const customer = await businessCustomer(p);
  for (const id of [caseID, other.c.id])
    for (const capability of ["view", "confirm-quote"] as const)
      await businessGrant(p, f.admin, customer.account.id, "service-case", id, capability);
  const principal = await authenticateQuoteV3Customer(
    p,
    new Headers({ cookie: "hua-customer=" + customer.token }),
  );
  const intent = async (quoteID: number) => {
    const q = await row(quoteID);
    return {
      action: "confirm",
      quote: quoteID,
      key: randomUUID(),
      confirmationVersion: 2,
      expectedCustomerID: customer.account.id,
      expectedQuoteUpdatedAt: q.updatedAt,
      expectedQuoteFingerprint: q.contractFingerprint,
    };
  };
  const original = await intent(quoteID),
    later = await intent(sibling.quote.id);
  const result = await confirmQuoteV3(p, principal, original);
  assert.deepEqual(result, { case: caseID, quote: quoteID });
  const accepted = await row(quoteID);
  assert.equal(accepted.status, "accepted");
  assert.deepEqual(validateQuoteV3Stored(accepted), frozen);
  const proof = await readQuoteV3Private(p, a.manager, {
    expectedActorID: f.manager.id,
    caseID,
    expectedCaseRevision: await revision(caseID),
    quote: quoteID,
  });
  assert.deepEqual(proof.estimate, {
    completeness: "unknown",
    label: "待核对",
    totalCostMinor: null,
    totalMarginMinor: null,
  });
  assert.equal(proof.proof?.record.reason, review.reason);
  assert.deepEqual(proof.proof.record.confirmed.unknownCost, [lineID]);
  const publicView = async () =>
    (await readAccessQuotes(p, customer.identity, caseID, { page: 1, limit: 25 })).docs.find(
      (q) => q.id === quoteID,
    );
  const published = await publicView();
  assert.ok(published);
  assert.equal(published.contractFingerprint, frozen.contractFingerprint);
  assert.deepEqual(published.lines, frozen.lines);
  const staff = await businessRead(p, f.actor, caseID);
  const normalCsv = await reportingExport(p, f.operator, { entity: "inquiries" });
  const adminCsv = await reportingExport(p, f.admin, {
    entity: "inquiries",
    includeSensitive: true,
  });
  assert.ok(normalCsv.csv.includes(f.own.inquiry.reference));
  assert.ok(adminCsv.csv.includes(f.own.inquiry.reference));
  const exportedInquiry = adminCsv.csv
    .split("\r\n")
    .find((line) => line.startsWith('"' + f.own.inquiry.reference + '",'));
  assert.ok(exportedInquiry?.includes("v1 / CNY / 10000 / 1234"));
  const excluded = `v${accepted.revision} / ${accepted.currency} / ${accepted.totalMinor} /`;
  for (const csv of [normalCsv.csv, adminCsv.csv]) assert.equal(csv.includes(excluded), false);
  for (const projection of [published, staff.quotes, staff.events, normalCsv.csv, adminCsv.csv])
    assert.doesNotMatch(
      JSON.stringify(projection),
      /B15_PRIVATE_UNKNOWN_APPROVAL|QUALIFICATION_ONLY_SECRET|PRIVATE_PARTY_BASIS|costDigest|unknownCost|costVersionID/,
    );
  const offer = () =>
    customerBusinessRead(
      p,
      customer.identity,
      new URLSearchParams({ resource: "quotes", caseID: String(other.c.id) }),
      { confirmationSession: "B15-eligibility-probe" },
    );
  assert.equal(Reflect.get(await offer(), "confirmationSession"), "B15-eligibility-probe");
  await providerCapabilityCommand(p, a.manager, {
    action: "pause",
    operationKey: randomUUID(),
    expectedActorID: f.manager.id,
    teamID: f.team.id,
    expectedRevision: f.capability.revision,
    id: f.capability.id,
    reason: "Fictional post-send qualification pause",
  });
  assert.equal(Object.hasOwn(await offer(), "confirmationSession"), false);
  await denied(() => confirmQuoteV3(p, principal, later));
  assert.equal((await row(sibling.quote.id)).status, "sent");
  await denied(async () => confirmQuoteV3(p, principal, await intent(quoteID)));
  const stable = await databaseFingerprints(db);
  assert.deepEqual(await confirmQuoteV3(p, principal, original), { ...result, duplicate: true });
  assert.deepEqual(await publicView(), published);
  assert.deepEqual(await row(quoteID), accepted);
  assert.deepEqual(await databaseFingerprints(db), stable);
  console.log(
    "PASS B15 retired A blocks send, B needs fresh approval and unknown-cost consent, " +
      "retired B confirms at its frozen price, paused capability preserves signed history",
  );
}

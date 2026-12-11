import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { businessAction, confirmQuote } from "../../src/server/business/service";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteCommandFixture } from "./quote-command-fixture";
import { approveSingleUnknownLifecycle } from "./quote-lifecycle-fixture";
import { businessCustomer } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteLifecycleLegacy(p: Payload, db: pg.Client) {
  const f = await quoteCommandFixture(p);
  const revision = async () =>
    (await p.findByID({ collection: "service-cases", id: f.own.c.id, depth: 0 })).revision;
  const action = async (operation: string, extra: Record<string, unknown>) =>
    businessAction(p, f.operator, {
      action: operation,
      id: f.own.c.id,
      revision: await revision(),
      key: randomUUID(),
      ...extra,
    });
  await action("quote", {
    quote: {
      title: "Explicit legacy format2",
      scope: "Legacy public scope",
      included: "Legacy included",
      excluded: "Legacy excluded",
      terms: "Legacy terms",
      currency: "CNY",
      expiresAt: f.at(48),
      lineFormat: 2,
      lines: [
        {
          label: "Legacy company service",
          quantity: 2,
          unitMinor: 15000,
          serviceSource: "company",
        },
      ],
    },
  });
  const old = (
    await p.find({
      collection: "service-quotes",
      where: { serviceCase: { equals: f.own.c.id } },
      sort: "-revision",
      limit: 1,
      depth: 0,
    })
  ).docs[0];
  assert.equal(old.lineFormat, 2);
  await action("submit-review", { quote: old.id });
  const pending = await p.findByID({ collection: "service-quotes", id: old.id, depth: 0 });
  await businessAction(p, f.manager, {
    action: "review",
    id: f.own.c.id,
    revision: await revision(),
    key: randomUUID(),
    quote: old.id,
    quoteUpdatedAt: pending.updatedAt,
    decision: "approved",
    reason: "Legacy explicit approval",
  });
  const originalSend = {
    action: "send",
    id: f.own.c.id,
    revision: await revision(),
    key: randomUUID(),
    quote: old.id,
  };
  await businessAction(p, f.operator, originalSend);
  const customer = await businessCustomer(p, false);
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: customer.account.id,
      inquiry: f.own.inquiry.id,
      active: true,
      verifiedBy: f.admin.id,
      verifiedAt: new Date().toISOString(),
      verificationReason: "Fictional explicit legacy link",
      dedupe: randomUUID(),
    },
  });
  const confirm = { action: "confirm", quote: old.id, key: randomUUID() };
  const accepted = await confirmQuote(p, customer.identity, confirm);
  const history = await p.findByID({ collection: "service-quotes", id: old.id, depth: 0 });
  assert.equal(history.status, "accepted");
  assert.ok(history.confirmedAt);
  const body = {
    ...structuredClone(f.intent),
    operationKey: randomUUID(),
    expectedCaseRevision: await revision(),
  };
  const x = await approveSingleUnknownLifecycle(p, f, body);
  const stage = async (target: "paused" | "discovery") =>
    quoteV3Action(p, f.actor, {
      protocol: "quote-v3",
      action: "stage",
      expectedActorID: f.operator.id,
      caseID: f.own.c.id,
      expectedCaseRevision: await revision(),
      operationKey: randomUUID(),
      stage: target,
      reason: "Explicit legacy accepted transition",
    });
  await stage("paused");
  const paused = await p.findByID({ collection: "service-cases", id: f.own.c.id, depth: 0 });
  assert.equal(paused.acceptedQuote, old.id);
  assert.equal(paused.latestQuote, old.id);
  assert.equal(paused.resourceConfirmed, false);
  assert.deepEqual(
    await p.findByID({ collection: "service-quotes", id: old.id, depth: 0 }),
    history,
  );
  await stage("discovery");
  const resumed = await p.findByID({ collection: "service-cases", id: f.own.c.id, depth: 0 });
  assert.equal(resumed.acceptedQuote, null);
  assert.equal(resumed.latestQuote, null);
  await quoteV3Action(p, f.actor, await x.send());
  const previous = await p.findByID({ collection: "service-quotes", id: old.id, depth: 0 });
  assert.equal(previous.status, "superseded");
  assert.deepEqual({ ...previous, status: history.status, updatedAt: history.updatedAt }, history);
  const before = await databaseFingerprints(db);
  assert.deepEqual(await confirmQuote(p, customer.identity, confirm), {
    ...accepted,
    duplicate: true,
  });
  assert.deepEqual(await businessAction(p, f.operator, originalSend), {
    case: f.own.c.id,
    duplicate: true,
  });
  await assert.rejects(() => action("send", { quote: old.id }), { status: 409 });
  assert.deepEqual(await databaseFingerprints(db), before);
  const current = await p.findByID({ collection: "service-cases", id: f.own.c.id, depth: 0 });
  assert.equal(current.latestQuote, x.quote.id);
  assert.equal(current.acceptedQuote, null);
  assert.equal(current.resourceConfirmed, false);
  console.log(
    "PASS B09 actual legacy2 approval/send/customer-confirm history superseded unchanged; original old send/confirm keys replay only, new old send sealed",
  );
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { QuoteV3CreateIntent } from "../../src/lib/quote-v3-types";
import { assemblyCost, type AssemblyFixture, type AssemblyResolve } from "./quote-assembly-fixture";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteAssemblyCosts(
  f: AssemblyFixture,
  intent: QuoteV3CreateIntent,
  resolve: AssemblyResolve,
  db: pg.Client,
) {
  const manager = f.actors.get(f.manager.id)!;
  const asManager = (id: number | null) => {
    const body = structuredClone(intent);
    body.expectedActorID = f.manager.id;
    body.quote.lines[0].costVersionID = id;
    return body;
  };
  const cost = await assemblyCost(f);
  const selected = asManager(cost.id);
  const before = await databaseFingerprints(db);
  const known = await resolve(selected, manager);
  assert.equal(known.lines[0].cost.unitCostMinor, 835);
  assert.equal(known.lines[0].cost.lineCostMinor, 1670);
  assert.equal(JSON.stringify(known.quote).includes("COST_ONLY_SECRET"), false);
  assert.equal((await resolve(asManager(null), manager)).lines[0].cost.unitCostMinor, null);
  const find = f.p.find.bind(f.p);
  let costReads = 0;
  f.p.find = (async (args: Parameters<typeof find>[0]) => {
    if (args.collection === "catalog-cost-versions") costReads++;
    return find(args);
  }) as typeof find;
  try {
    for (const value of [null, cost.id]) {
      const ordinary = structuredClone(intent);
      ordinary.quote.lines[0].costVersionID = value;
      await assert.rejects(() => resolve(ordinary), { status: 403 });
    }
    await resolve(intent);
    assert.equal(costReads, 0, "ordinary resolution never reads private cost rows or counts");
  } finally {
    f.p.find = find;
  }
  assert.deepEqual(await databaseFingerprints(db), before);
  const zeroLabor = Object.fromEntries(
    ["presale", "preparation", "travel-wait", "onsite", "aftercare"].map((k) => [
      k,
      { minutes: 0, hourlyMinor: 0 },
    ]),
  );
  const zeroCost = await assemblyCost(f, { labor: zeroLabor });
  assert.equal((await resolve(asManager(zeroCost.id), manager)).lines[0].cost.lineCostMinor, 0);
  await assert.rejects(() => resolve(asManager(2147483647), manager), { status: 409 });
  const foreign = await assemblyCost(f, {
    teamID: f.foreign.id,
    subjectID: f.foreignOperator.id,
    capabilityID: f.foreignCapability.id,
  });
  await assert.rejects(() => resolve(asManager(foreign.id), manager), { status: 409 });
  const normalFind = f.p.find.bind(f.p);
  f.p.find = (async (args: Parameters<typeof normalFind>[0]) => {
    const result = await normalFind(args);
    return args.collection === "catalog-cost-versions"
      ? { ...result, docs: result.docs.map((row) => ({ ...row, scopeRevision: "z".repeat(64) })) }
      : result;
  }) as typeof normalFind;
  try {
    await assert.rejects(() => resolve(selected, manager), { status: 503 });
  } finally {
    f.p.find = normalFind;
  }
  const million = await assemblyCost(f, {
    labor: zeroLabor,
    expenses: {
      supplier: { kind: "amount", minor: 100000000, reason: null },
      transport: { kind: "amount", minor: 0, reason: null },
      acquisition: { kind: "amount", minor: 0, reason: null },
      other: { kind: "amount", minor: 0, reason: null },
    },
  });
  const costOverflow = asManager(million.id);
  costOverflow.quote.lines[0].quantity = 11;
  await assert.rejects(() => resolve(costOverflow, manager), { status: 409 });
  costOverflow.quote.lines = Array.from({ length: 12 }, (_, i) => ({
    ...structuredClone(costOverflow.quote.lines[0]),
    quantity: 1,
    clientLineKey: randomUUID(),
    costVersionID: i === 11 ? null : million.id,
  }));
  await assert.rejects(
    () => resolve(costOverflow, manager),
    { status: 409 },
    "known subtotal cannot exceed cap even alongside unknown",
  );
  for (const changes of [
    { currency: "USD" },
    { unit: "per-hour" },
    { scopeRevision: "b".repeat(64) },
    { subjectID: f.other.id },
    { capabilityID: f.alternative.id },
    { fulfillment: "professional-coordination" },
    { validFrom: f.at(12) },
    { validUntil: f.at(25) },
  ]) {
    const wrong = await assemblyCost(f, changes);
    const before = await databaseFingerprints(db);
    await assert.rejects(() => resolve(asManager(wrong.id), manager), { status: 409 });
    assert.deepEqual(await databaseFingerprints(db), before);
  }
  await f.p.update({
    collection: "catalog-cost-versions",
    id: cost.id,
    context: { versionStorageToken },
    data: { state: "retired", revision: 4, retireReason: "Fictional retired cost" },
  });
  await assert.rejects(() => resolve(selected, manager), { status: 409 });
  const adjustment = structuredClone(intent);
  adjustment.quote.lines[0].adjustment = {
    unitMinor: 0,
    reason: "PRIVATE_ADJUSTMENT_REASON",
    customerNote: "Explicit zero price adjustment",
  };
  const zero = await resolve(adjustment);
  assert.equal(zero.quote.totalMinor, 0);
  assert.equal(zero.lines[0].reference.adjustmentReason, "PRIVATE_ADJUSTMENT_REASON");
  assert.equal(JSON.stringify(zero.quote).includes("PRIVATE_ADJUSTMENT_REASON"), false);
  const from = await f.createPrice({
    productKey: "sh-driving-assistance",
    actionCode: "driving-materials",
    priceMode: "from",
    priceConditions: "Explicit catalogue conditions",
  });
  const cap = await f.createCapability(f.operator, {
    productKey: "sh-driving-assistance",
    actionCode: "driving-materials",
  });
  const fromBody = structuredClone(intent);
  Object.assign(fromBody.quote.lines[0], {
    productKey: "sh-driving-assistance",
    actionCode: "driving-materials",
    priceID: from.id,
    capabilityID: cap.id,
  });
  await assert.rejects(() => resolve(fromBody), { status: 409 });
  fromBody.quote.lines[0].adjustment = {
    unitMinor: 12000,
    reason: "PRIVATE_FROM_REASON",
    customerNote: "Explicit final price",
  };
  await assert.rejects(() => resolve(fromBody), { status: 409 });
  fromBody.quote.lines[0].conditionsAcknowledgement = "Explicit appointment conditions";
  assert.equal((await resolve(fromBody)).quote.totalMinor, 24000);
  const large = await f.createPrice({
    productKey: "sh-car-rental-coordination",
    actionCode: "rental-needs",
    baseMinor: 100000000,
  });
  const largeCap = await f.createCapability(f.operator, {
    productKey: "sh-car-rental-coordination",
    actionCode: "rental-needs",
  });
  const overflow = structuredClone(intent);
  Object.assign(overflow.quote.lines[0], {
    productKey: "sh-car-rental-coordination",
    actionCode: "rental-needs",
    priceID: large.id,
    capabilityID: largeCap.id,
    quantity: 11,
  });
  await assert.rejects(() => resolve(overflow), { status: 409 });
  const valid = structuredClone(intent);
  valid.quote.lines = Array.from({ length: 30 }, () => ({
    ...structuredClone(intent.quote.lines[0]),
    clientLineKey: randomUUID(),
  }));
  assert.equal((await resolve(valid)).quote.totalMinor, 600000);
  console.log(
    "PASS B06b manager-only exact selected costs, unknown not zero, retired/wrong binding/window refusal, explicit from adjustment and safe totals",
  );
}

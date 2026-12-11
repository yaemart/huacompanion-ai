import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { businessAction } from "../../src/server/business/service";
import type { Payload } from "payload";
import type pg from "pg";
import { quoteCommandFixture } from "./quote-command-fixture";
import { assemblyCost } from "./quote-assembly-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { quoteContractFingerprintV3, validateQuoteV3Stored } from "../../src/lib/quote-v3-contract";
import type { QuoteV3CreateIntent } from "../../src/lib/quote-v3-types";
import type { quoteV3Action } from "../../src/server/business/quote-v3-service";

export async function quoteCommandChecks(p: Payload, db: pg.Client, action: typeof quoteV3Action) {
  const f = await quoteCommandFixture(p);
  const body = f.intent;
  const legacy = {
    action: "summary",
    id: f.own.c.id,
    revision: f.own.c.revision,
    key: randomUUID(),
    customerSummary: "Fictional prior legacy intent",
  };
  await businessAction(p, f.operator, legacy);
  f.own.c.revision++;
  body.expectedCaseRevision = f.own.c.revision;
  const before = await databaseFingerprints(db);
  const sequence = () => db.query("SELECT last_value,is_called FROM service_quotes_id_seq");
  const seq = (await sequence()).rows;
  for (const quote of [
    { ...body.quote, scope: "" },
    { ...body.quote, lines: [] },
  ]) {
    await assert.rejects(() => action(p, f.actor, { ...body, quote }), { status: 400 });
    assert.deepEqual(await databaseFingerprints(db), before);
    assert.deepEqual((await sequence()).rows, seq);
  }
  let getterRead = false;
  await assert.rejects(
    () =>
      action(p, f.actor, {
        ...body,
        get quote() {
          getterRead = true;
          return body.quote;
        },
      }),
    { status: 400 },
  );
  assert.equal(getterRead, false);
  await assert.rejects(() => action(p, { ...f.actor }, body), { status: 401 });
  await assert.rejects(
    () =>
      action(p, f.actor, {
        ...body,
        quote: { ...body.quote, lines: [{ ...body.quote.lines[0], costVersionID: null }] },
      }),
    { status: 403 },
  );
  const create = p.db.create.bind(p.db);
  for (const collection of [
    "service-quotes",
    "service-quote-catalog-links",
    "service-quote-cost-snapshots",
    "service-events",
    "service-quote-v3-receipts",
  ]) {
    p.db.create = (async (args: Parameters<typeof create>[0]) => {
      const result = await create(args);
      if (args.collection === collection) throw Error("fixture mid-write failure");
      return result;
    }) as typeof create;
    try {
      await assert.rejects(() => action(p, f.actor, body), /fixture mid-write failure/);
    } finally {
      p.db.create = create;
    }
    assert.deepEqual(await databaseFingerprints(db), before, collection + " must roll back");
  }
  const update = p.db.updateOne.bind(p.db);
  p.db.updateOne = (async (args: Parameters<typeof update>[0]) => {
    const result = await update(args);
    if (args.collection === "service-cases") throw Error("fixture case revision write failure");
    return result;
  }) as typeof update;
  try {
    await assert.rejects(() => action(p, f.actor, body), /fixture case revision write failure/);
  } finally {
    p.db.updateOne = update;
  }
  assert.deepEqual(await databaseFingerprints(db), before);
  const parallel = await Promise.all([
    action(p, f.actor, body),
    action(p, f.actor, structuredClone(body)),
  ]);
  const saved = parallel.find((r) => !r.duplicate)!;
  assert.ok(saved);
  assert.deepEqual(
    parallel.find((r) => r.duplicate),
    { ...saved, duplicate: true },
  );
  assert.ok(saved.quote);
  assert.equal(saved.quoteRevision, 2, "legacy versions count towards the new revision");
  const physical = async (id: number) =>
    (await db.query("SELECT * FROM service_quotes WHERE id=$1", [id])).rows[0];
  const row = await physical(saved.quote);
  const frozen = validateQuoteV3Stored({
    ...row,
    serviceCase: row.service_case_id,
    lineFormat: Number(row.line_format),
    contractSchema: Number(row.contract_schema),
    revision: Number(row.revision),
    contractFingerprint: row.contract_fingerprint,
    totalMinor: Number(row.total_minor),
    expiresAt: new Date(row.expires_at).toISOString(),
    termsRevision: row.terms_revision,
    termsSource: row.terms_source,
  });
  assert.equal(quoteContractFingerprintV3(frozen), row.contract_fingerprint);
  const counts = (
    await db.query(
      `SELECT
    (SELECT count(*)::int FROM service_quote_catalog_links WHERE quote_id=$1) links,
    (SELECT count(*)::int FROM service_quote_cost_snapshots WHERE quote_id=$1) costs,
    (SELECT count(*)::int FROM service_quote_v3_receipts WHERE quote_id=$1) receipts`,
      [saved.quote],
    )
  ).rows[0];
  assert.deepEqual(counts, { links: 1, costs: 1, receipts: 1 });
  const event = (await db.query("SELECT * FROM service_events WHERE id=$1", [saved.eventID]))
    .rows[0];
  assert.equal(event.reason, null);
  assert.deepEqual(event.detail, {
    protocol: "quote-v3",
    quote: saved.quote,
    quoteRevision: 2,
    contractFingerprint: frozen.contractFingerprint,
    code: "saved",
  });
  assert.deepEqual(Object.keys(saved).sort(), ["case", "eventID", "quote", "quoteRevision"]);
  const c = await p.findByID({ collection: "service-cases", id: saved.case, depth: 0 });
  assert.equal(c.revision, f.own.c.revision + 1);
  assert.equal(c.stage, f.own.c.stage);
  assert.equal(c.latestQuote, f.own.quote.id);
  assert.deepEqual(await action(p, f.actor, body), { ...saved, duplicate: true });
  await assert.rejects(
    () => action(p, f.actor, { ...body, quote: { ...body.quote, title: "different same key" } }),
    { status: 409 },
  );
  const freshBody = async (): Promise<QuoteV3CreateIntent> => ({
    ...structuredClone(body),
    operationKey: randomUUID(),
    expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: saved.case }))
      .revision,
  });
  const known = await assemblyCost(f);
  const managerBody = await freshBody();
  managerBody.expectedActorID = f.manager.id;
  managerBody.quote.lines[0].costVersionID = known.id;
  const managerSaved = await action(p, f.actors.get(f.manager.id)!, managerBody);
  assert.ok(managerSaved.quote);
  assert.equal(
    (
      await db.query(
        "SELECT snapshot->>'completeness' value FROM service_quote_cost_snapshots WHERE quote_id=$1",
        [managerSaved.quote],
      )
    ).rows[0].value,
    "complete",
  );
  await p.update({
    collection: "staff",
    user: f.admin,
    id: f.manager.id,
    data: { role: "operations" },
  });
  const downgraded = await f.refresh(f.manager);
  const find = p.db.findOne.bind(p.db);
  let sensitiveReads = 0;
  p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
    if (
      [
        "service-quote-v3-receipts",
        "service-quote-cost-snapshots",
        "catalog-cost-versions",
      ].includes(args.collection)
    )
      sensitiveReads++;
    return find(args);
  }) as typeof find;
  try {
    await assert.rejects(() => action(p, downgraded, managerBody), { status: 403 });
    assert.equal(
      sensitiveReads,
      0,
      "lost cost permission must reject before original receipt or private cost lookup",
    );
  } finally {
    p.db.findOne = find;
    await p.update({
      collection: "staff",
      user: f.admin,
      id: f.manager.id,
      data: { role: "manager" },
    });
    await f.refresh(f.manager);
  }
  const copy = await freshBody();
  copy.source = {
    baseQuoteID: managerSaved.quote,
    sourceUpdatedAt: new Date((await physical(managerSaved.quote)).updated_at).toISOString(),
  };
  const copied = await action(p, f.actor, copy);
  const cost = (
    await db.query("SELECT snapshot FROM service_quote_cost_snapshots WHERE quote_id=$1", [
      copied.quote,
    ])
  ).rows[0].snapshot;
  assert.equal(cost.completeness, "unknown");
  assert.equal(cost.lineCostMinor, null);
  const stale = await freshBody();
  stale.source = { ...copy.source, sourceUpdatedAt: f.at(-1) };
  const stable = await databaseFingerprints(db);
  await assert.rejects(() => action(p, f.actor, stale), { status: 409 });
  assert.deepEqual(await databaseFingerprints(db), stable);
  await f.retirePrice(f.price);
  const replacement = await f.createPrice({ baseMinor: 22222 });
  const retired = await databaseFingerprints(db);
  assert.deepEqual(await action(p, f.actor, body), { ...saved, duplicate: true });
  assert.deepEqual(await databaseFingerprints(db), retired);
  assert.equal((await physical(saved.quote)).lines[0].priceSnapshot.baseMinor, 10000);
  const obsolete = await freshBody();
  await assert.rejects(() => action(p, f.actor, obsolete), { status: 409 });
  const staleStage = {
    protocol: "quote-v3",
    action: "stage",
    expectedActorID: f.operator.id,
    caseID: saved.case,
    expectedCaseRevision: c.revision,
    operationKey: randomUUID(),
    stage: "paused",
    reason: "Explicit stale stage intent",
  };
  await assert.rejects(() => action(p, f.actor, staleStage), { status: 409 });
  assert.deepEqual(await databaseFingerprints(db), retired);
  console.log(
    "PASS B07 atomic rows, six rollbacks, concurrent same-key once, ID/hash/revision, strict input, lost-cost-role denial, cost-free copy and retired-price replay",
  );
  return { f, body, saved, freshBody, replacement, legacy };
}

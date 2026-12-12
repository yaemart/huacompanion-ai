import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import type { ServiceQuote } from "../../payload-types";
import { readQuoteV3Private } from "../../src/server/business/quote-v3-projection";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteV3Record } from "../../src/lib/quote-v3-contract";
import { privateCostFixture } from "./quote-private-projection-checks";
import { assemblyProvider } from "./quote-assembly-fixture";
import { quoteDecisionFixture } from "./quote-decision-fixture";
import { observePrivateReads } from "./quote-private-read-observer";
import { databaseFingerprints } from "./database-fingerprints";

async function thirdPartyMargin(p: Payload, db: pg.Client) {
  const x = await privateCostFixture(p, true);
  const provider = await assemblyProvider(x.f);
  await p.updateGlobal({
    slug: "public-company-settings",
    user: x.f.admin,
    data: { allowQuoteCollection: true },
  });
  const failures: unknown[] = [];
  for (const kind of ["pay-third-party", "hua-collects-for-third-party", "mixed"] as const) {
    const body = structuredClone(x.f.intent);
    body.expectedActorID = x.f.manager.id;
    body.expectedCaseRevision = (await x.query()).expectedCaseRevision;
    body.operationKey = randomUUID();
    body.quote.lines[0].costVersionID = x.cost.id;
    const modes =
      kind === "mixed"
        ? (["pay-hua", "pay-third-party", "hua-collects-for-third-party"] as const)
        : [kind];
    body.quote.lines = modes.map((mode) => {
      const line = structuredClone(body.quote.lines[0]);
      line.clientLineKey = randomUUID();
      if (mode === "pay-third-party")
        line.responsibility.payee = {
          kind: "provider",
          id: provider.id,
          basisRef: "PRIVATE_PAYEE_BASIS",
          duty: "Provider receives own fee",
        };
      line.paymentArrangement =
        mode === "hua-collects-for-third-party"
          ? {
              kind: mode,
              thirdPartyFeeNote: "Third-party fee",
              depositNote: "No deposit",
              collection: {
                beneficiary: {
                  kind: "provider",
                  id: provider.id,
                  basisRef: "PRIVATE_BENEFICIARY_BASIS",
                  duty: "Receives collected own fee",
                },
                reason: "PRIVATE_COLLECTION_REASON",
                customerNote: "Hua only collects for the provider",
              },
            }
          : {
              kind: mode,
              thirdPartyFeeNote: "Third-party fee",
              depositNote: "No deposit",
              collection: null,
            };
      return line;
    });
    const saved = await quoteV3Action(p, x.manager, body);
    const before = await databaseFingerprints(db);
    try {
      const value = quoteV3Record(
        await readQuoteV3Private(p, x.manager, {
          ...(await x.query()),
          quote: saved.quote,
        }),
      );
      const estimate = quoteV3Record(value.estimate);
      assert.equal(estimate.totalCostMinor, 0);
      assert.equal(estimate.completeness, "complete");
      assert.equal(estimate.totalMarginMinor, null, kind + " is not Hua revenue");
      assert.equal(estimate.marginReason, "包含第三方对价，暂不估算毛利");
      assert.deepEqual(await databaseFingerprints(db), before);
      console.log(
        "PASS B10b review " +
          kind +
          " keeps known costs but never counts third-party funds as Hua margin",
      );
    } catch (error) {
      failures.push(error);
      console.error("FAIL B10b review margin " + kind, error);
    }
  }
  const history = quoteV3Record(await readQuoteV3Private(p, x.manager, await x.query()));
  assert.equal(history.proof, null, "a superseded unpublished draft legitimately has no proof");
  if (failures.length) throw new AggregateError(failures, "Third-party margin checks failed");
}

async function lifecycleProof(p: Payload, db: pg.Client) {
  const x = await quoteDecisionFixture(p, true);
  const query = async () => ({
    expectedActorID: x.f.manager.id,
    caseID: x.saved.case,
    quote: x.quote.id,
    expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: x.saved.case }))
      .revision,
  });
  const failures: unknown[] = [];
  for (const reviewed of [false, true]) {
    if (reviewed) await quoteV3Action(p, x.manager, await x.decision(x.manager, "rejected"));
    const input = await query();
    const before = await databaseFingerprints(db);
    const one = p.db.findOne.bind(p.db);
    for (const status of ["sent", "accepted", "superseded", "withdrawn"] as const) {
      let touched = false;
      p.db.findOne = (async (args: Parameters<typeof one>[0]) => {
        const row = await one(args);
        if (row && args.collection === "service-quotes" && args.select?.reviewStatus) {
          touched = true;
          return { ...row, status, sentAt: x.f.at(-1) };
        }
        return row;
      }) as typeof one;
      try {
        await assert.rejects(() => readQuoteV3Private(p, x.manager, input), { status: 503 });
        assert.equal(touched, true);
        assert.deepEqual(await databaseFingerprints(db), before);
      } catch (error) {
        failures.push(error);
        console.error("FAIL B10b review lifecycle " + status + " rejected=" + reviewed, error);
      } finally {
        p.db.findOne = one;
      }
    }
  }
  if (failures.length) throw new AggregateError(failures, "Lifecycle proof checks failed");
  console.log(
    "PASS B10b review published states require actual approval; pending/missing or rejected proof503, zero writes",
  );
}

async function originalCase(p: Payload, db: pg.Client) {
  const x = await privateCostFixture(p);
  const body = structuredClone(x.f.intent);
  body.expectedActorID = x.f.manager.id;
  body.operationKey = randomUUID();
  body.caseID = x.f.neighbor.c.id;
  body.expectedCaseRevision = x.f.neighbor.c.revision;
  body.quote.lines[0].costVersionID = x.cost.id;
  const saved = await quoteV3Action(p, x.manager, body);
  const input = { ...(await x.query()), quote: saved.quote };
  assert.equal(
    (await p.findByID({ collection: "service-cases", id: saved.case })).revision,
    input.expectedCaseRevision,
  );
  const before = await databaseFingerprints(db);
  const watch = observePrivateReads(p);
  const find = p.findByID.bind(p);
  let touched = false;
  p.findByID = (async (args: Parameters<typeof find>[0]) => {
    const row = await find(args);
    if (
      args.collection === "service-cases" &&
      args.id === input.caseID &&
      args.select &&
      Reflect.get(args.select, "revision") === true
    ) {
      touched = true;
      return { ...row, id: saved.case };
    }
    return row;
  }) as typeof find;
  try {
    await assert.rejects(() => readQuoteV3Private(p, x.manager, input), { status: 503 });
    assert.equal(touched, true);
    assert.equal(watch.queries, 0, "original case mismatch denies before any private SQL");
  } finally {
    p.findByID = find;
    watch.restore();
  }
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS B10b review original requested case cannot switch to another same-team/revision case, zero private queries/writes",
  );
}

export async function quotePrivateProjectionReview(p: Payload, db: pg.Client) {
  const failures: unknown[] = [];
  for (const check of [thirdPartyMargin, lifecycleProof, originalCase]) {
    try {
      await check(p, db);
    } catch (error) {
      failures.push(error);
      console.error(check.name, error);
    }
  }
  if (failures.length) throw new AggregateError(failures, "Private review checks failed");
}

export async function quotePrivateUnpublishedHistory(p: Payload, db: pg.Client) {
  const x = await privateCostFixture(p);
  assert.ok(x.saved.quote);
  const q = await p.db.findOne<ServiceQuote>({
    collection: "service-quotes",
    where: { id: { equals: x.saved.quote } },
  });
  assert.ok(q);
  await quoteV3Action(p, x.manager, {
    protocol: "quote-v3",
    action: "withdraw",
    ...(await x.query()),
    operationKey: randomUUID(),
    expectedQuoteUpdatedAt: q.updatedAt,
    reason: "Explicit never-published draft withdrawal",
  });
  const before = await databaseFingerprints(db);
  const value = quoteV3Record(await readQuoteV3Private(p, x.manager, await x.query()));
  assert.equal(value.proof, null);
  assert.equal(quoteV3Record(value.estimate).totalCostMinor, 1670);
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS B10b review actual never-published draft withdrawal remains privately readable without fabricated proof, zero writes",
  );
}

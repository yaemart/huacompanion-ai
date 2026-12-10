import assert from "node:assert/strict";
import type { Payload } from "payload";
import type pg from "pg";
import { quoteCatalogOptions } from "../../src/server/business/quote-v3-catalog";
import { catalogVersionOptions } from "../../src/server/catalog/pricing-options";
import { quoteOptionsFixture } from "./quote-options-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteOptionsChecks(p: Payload, db: pg.Client) {
  const f = await quoteOptionsFixture(p);
  const actor = f.actors.get(f.operator.id)!;
  const read = (query: unknown = f.query, user = actor) => quoteCatalogOptions(p, user, query);
  const before = await databaseFingerprints(db);
  const first = await read();
  assert.equal(first.price?.id, f.price.id);
  assert.deepEqual(
    first.capabilities.map((c) => c.id),
    [f.capability.id, f.alternative.id],
  );
  assert.equal(first.capabilities[0].subject.id, f.operator.id);
  for (const forbidden of [
    "QUALIFICATION_ONLY_SECRET",
    "qualificationBasis",
    "checkedBy",
    "checkedAt",
    "reviewReason",
    "costVersion",
    "costDigest",
    "email",
    "password",
    "salary",
    "phone",
  ])
    assert.equal(
      JSON.stringify(first).includes(forbidden),
      false,
      `public options must omit ${forbidden}`,
    );
  assert.deepEqual(
    await databaseFingerprints(db),
    before,
    "read-only options cannot write any table",
  );
  const find = p.find.bind(p);
  async function denied(run: () => Promise<unknown>, status: number) {
    let catalogReads = 0;
    const before = await databaseFingerprints(db);
    p.find = (async (args: Parameters<typeof find>[0]) => {
      if (args.collection.startsWith("catalog-") || args.collection === "provider-capabilities")
        catalogReads++;
      return find(args);
    }) as typeof find;
    try {
      await assert.rejects(run, { status });
      assert.equal(
        catalogReads,
        0,
        "case authorization must precede catalog counts and data reads",
      );
      assert.deepEqual(await databaseFingerprints(db), before);
    } finally {
      p.find = find;
    }
  }
  await denied(() => read(f.query, { ...actor }), 401);
  await denied(() => read({ ...f.query, expectedActorID: f.other.id }), 403);
  for (const caseID of [f.neighbor.c.id, f.foreignCase.c.id, 2147483647])
    await denied(() => read({ ...f.query, caseID }), 404);
  await denied(
    () => read({ ...f.query, expectedCaseRevision: f.query.expectedCaseRevision + 1 }),
    409,
  );
  await denied(() => read({ ...f.query, teamID: f.team.id }), 400);
  await denied(() => read({ ...f.query, resource: "cost-options" }), 400);
  const managerResult = await read(
    { ...f.query, expectedActorID: f.manager.id, caseID: f.neighbor.c.id },
    f.actors.get(f.manager.id)!,
  );
  assert.equal(managerResult.price?.id, f.price.id);
  const adminResult = await read(
    { ...f.query, expectedActorID: f.admin.id, caseID: f.foreignCase.c.id },
    f.actors.get(f.admin.id)!,
  );
  assert.equal(
    adminResult.price?.id,
    f.foreignPrice.id,
    "admin must load the explicitly opened case's team",
  );
  assert.deepEqual(
    adminResult.capabilities.map((c) => c.id),
    [f.foreignCapability.id],
  );
  console.log(
    "PASS B06 native case owner/team/revision, no arbitrary team and public privacy with zero read writes",
  );
  const futurePrice = await f.createPrice({
    productKey: "sh-driving-assistance",
    actionCode: "driving-materials",
    validFrom: f.at(48),
  });
  await f.createCapability(f.operator, {
    productKey: "sh-driving-assistance",
    actionCode: "driving-materials",
  });
  const futureQuery = {
    ...f.query,
    productKey: "sh-driving-assistance",
    actionCode: "driving-materials",
    startsAt: f.at(72),
    endsAt: f.at(73),
  };
  assert.equal(
    (await read(futureQuery)).price,
    null,
    "future effective price must not become a current P2b selection",
  );
  const legacyQuery: Record<string, unknown> = { ...futureQuery };
  delete legacyQuery.caseID;
  delete legacyQuery.expectedCaseRevision;
  const old = await catalogVersionOptions(p, f.actors.get(f.manager.id)!, {
    ...legacyQuery,
    expectedActorID: f.manager.id,
    teamID: f.team.id,
  });
  assert.equal(
    old.price?.id,
    futurePrice.id,
    "old manager window-only contract must keep allowing future coverage",
  );
  assert.equal(
    (await read({ ...f.query, endsAt: f.price.validUntil })).price,
    null,
    "end equal to price validUntil must be rejected",
  );
  const overlap = await f.createPrice();
  await assert.rejects(read, { status: 503 });
  await f.retirePrice(overlap);
  assert.equal((await read()).price?.id, f.price.id);
  for (const collection of ["catalog-price-versions", "provider-capabilities"] as const) {
    for (const fault of ["truncated", "malformed"] as const) {
      p.find = (async (args: Parameters<typeof find>[0]) => {
        const result = await find(args);
        if (args.collection !== collection) return result;
        if (fault === "truncated") return { ...result, totalDocs: result.docs.length + 1001 };
        return {
          ...result,
          docs: result.docs.map((row, index) =>
            index
              ? row
              : {
                  ...row,
                  [collection === "provider-capabilities" ? "qualificationBasis" : "unit"]: null,
                },
          ),
        };
      }) as typeof find;
      const before = await databaseFingerprints(db);
      try {
        await assert.rejects(read, { status: 503 });
      } finally {
        p.find = find;
      }
      assert.deepEqual(await databaseFingerprints(db), before);
    }
  }
  console.log(
    "PASS B06 current-effective restriction preserves old future window semantics; exclusive end, overlap, malformed/truncated close",
  );
  return f;
}

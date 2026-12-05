import assert from "node:assert/strict";
import pg from "pg";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { versionRetireFixture } from "../helpers/version-retire-fixture";
import { businessCase } from "../helpers/customer-business-fixture";
import { databaseFingerprints } from "../helpers/database-fingerprints";
assertCrmTarget(process.env.DATABASE_URL ?? "");
assert.equal(process.env.APP_ENV, "local");
assert.equal(process.env.HUA_CRM_ISOLATED, "true");
assert.equal(process.env.HUA_DEMO_SCHEMA_PUSH, "false");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let payload: Awaited<ReturnType<typeof import("payload").getPayload>> | undefined;
try {
  const { getPayload } = await import("payload");
  const p = (payload = await getPayload({
    config: (await import("../../src/payload.config")).default,
  }));
  const { catalogVersionCommand: command } = await import("../../src/server/catalog/pricing");
  const x = await versionRetireFixture(p),
    actor = x.actors.get(x.manager.id)!;
  const historical = await businessCase(p, x.admin, 2);
  await p.update({
    collection: "service-quotes",
    id: historical.quotes[1].id,
    data: {
      status: "accepted",
      lineFormat: 2,
      lines: [
        {
          lineId: "old-line",
          label: "Historical help",
          quantity: 1,
          unitMinor: 10000,
          mode: "managed",
          serviceName: "Fictional company",
          contractName: "Fictional company",
          payeeName: "Fictional company",
        },
      ],
    },
  });
  const quoteHistory = (await databaseFingerprints(db)).filter((r) =>
    ["service_quotes", "service_cases", "inquiries"].includes(r.table),
  );
  const finishMigration = await (
    await import("../helpers/version-retire-migration")
  ).retireMigration(p, db, x);
  await (await import("../helpers/version-retire-review")).retireBindings(p, db, x);
  const target = await x.fresh(),
    body = x.intent(target);
  const before = await p.findByID({
    collection: "catalog-price-versions",
    id: target.id,
    depth: 0,
  });
  const result = await command(p, actor, body);
  assert.deepEqual(result, {
    operationKey: body.command.operationKey,
    kind: "price",
    id: target.id,
    revision: 4,
    state: "retired",
    replayed: false,
  });
  const after = await p.findByID({ collection: "catalog-price-versions", id: target.id, depth: 0 });
  for (const key of [
    "definition",
    "owner",
    "version",
    "reviewedBy",
    "reviewedAt",
    "reviewReason",
    "validFrom",
    "validUntil",
    "scopeRevision",
  ] as const)
    assert.deepEqual(after[key], before[key]);
  assert.equal(after.retireReason, body.command.reason);
  const snapshot = await databaseFingerprints(db);
  assert.deepEqual(await command(p, actor, body), { ...result, replayed: true });
  assert.deepEqual(await databaseFingerprints(db), snapshot);
  await (await import("../helpers/version-retire-cases")).retireCases(p, db, x);
  await finishMigration();
  await (await import("../helpers/version-retire-races")).retireRaces(p, db, x);
  assert.deepEqual(
    await databaseFingerprints(db, quoteHistory),
    quoteHistory,
    "old sent/confirmed quote1/2 and cases unchanged",
  );
  console.log(
    "PASS real PG native retirement, frozen history, original receipt, migration and fault/race coverage",
  );
} finally {
  await payload?.destroy();
  await db.end();
}
process.exit(0);

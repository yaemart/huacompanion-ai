import assert from "node:assert/strict";
import pg from "pg";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { quotePrivateFixture } from "../helpers/quote-private-fixture";
import { quoteContractFingerprintV3 } from "../../src/lib/quote-v3-contract";
import { quoteV3PrivateDigest } from "../../src/lib/quote-v3-protocol";
import type { PayloadRequest } from "payload";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let payload: Awaited<ReturnType<typeof import("payload").getPayload>> | undefined;
try {
  // This suite owns the predecessor B03/B04a schema; current B04b is tested separately.
  await (
    await import("../../src/migrations/20261209_140000_quote_v3_evidence")
  ).down({ db: { execute: (s: string) => db.query(s) } } as never);
  assert.ok(
    (await db.query("SELECT to_regclass('public.service_quote_cost_snapshots') AS name")).rows[0]
      .name,
    "cost storage migration must create its private table",
  );
  const { getPayload, handleEndpoints } = await import("payload");
  const p = (payload = await getPayload({
    config: (await import("../../src/payload.config")).default,
  }));
  const f = await quotePrivateFixture(p);
  const { insertQuoteV3CatalogLinks } = await import("../../src/server/business/quote-v3-storage");
  const { insertQuoteV3Costs } = await import("../../src/server/business/quote-v3-cost-storage");
  const { quoteV3StorageSession } = await import("../../src/cms/business/quote-v3-trusted");
  const migration = await import("../../src/migrations/20261209_110000_quote_v3_cost_storage");
  const oldRows = await databaseFingerprints(db);
  const args = { db: { execute: (sql: string) => db.query(sql) } } as never;
  for (let i = 0; i < 2; i++) {
    await migration.down(args);
    await migration.up(args);
    assert.deepEqual(await databaseFingerprints(db), oldRows);
  }
  console.log(
    "PASS empty/current-schema migration repeat up/down preserves old quote/cost fingerprints",
  );
  async function denied(run: () => Promise<unknown>, code?: string, message?: RegExp) {
    const before = await databaseFingerprints(db);
    await assert.rejects(run, (error: unknown) => {
      const e = error as {
        cause?: { code: string; message: string };
        code: string;
        message: string;
      };
      const actual = e.cause ?? e;
      if (code) assert.equal(actual.code, code);
      if (message) assert.match(actual.message, message);
      return true;
    });
    assert.deepEqual(await databaseFingerprints(db), before, "rejection must have zero writes");
  }
  type Bundle = typeof f.prototype;
  async function rawCost(req: PayloadRequest, bundle: Bundle, definition: unknown = null) {
    const session = await quoteV3StorageSession(p, req);
    const line = bundle.lines[0];
    await session.execute("SELECT set_config('hua.quote_v3_cost','on',true)");
    return p.db.create({
      collection: "service-quote-cost-snapshots",
      req,
      data: {
        quote: bundle.quote.id,
        lineId: line.lineId,
        costVersion: line.cost.costVersion,
        snapshot: line.cost,
        definition,
      },
    });
  }
  for (const links of [false, true])
    await denied(
      () =>
        f.transaction(async (req) => {
          const bundle = await f.reserved(req);
          await f.save(req, bundle);
          if (links) await insertQuoteV3CatalogLinks(p, req, bundle);
        }),
      "23514",
      /Incomplete quote private rows/,
    );
  console.log(
    "PASS deferred COMMIT refuses missing links/costs and preserves all table fingerprints",
  );
  const stored = await f.transaction(async (req) => {
    const bundle = await f.reserved(req);
    await f.save(req, bundle);
    await insertQuoteV3CatalogLinks(p, req, bundle);
    const ids = await insertQuoteV3Costs(p, req, bundle);
    return { bundle, id: ids[0] };
  });
  const saved = (
    await db.query("SELECT * FROM service_quote_cost_snapshots WHERE id=$1", [stored.id])
  ).rows[0];
  assert.equal(saved.quote_id, stored.bundle.quote.id);
  assert.equal(saved.line_id, stored.bundle.quote.lines[0].lineId);
  assert.equal(saved.cost_version_id, null);
  assert.equal(saved.definition, null);
  assert.deepEqual(saved.snapshot, stored.bundle.lines[0].cost);
  assert.equal(saved.snapshot.unitCostMinor, null);
  assert.equal(saved.snapshot.lineCostMinor, null);
  console.log(
    "PASS canonical unknown is a real committed private row, never zero or a missing row",
  );
  await denied(
    async () => {
      await db.query("BEGIN");
      try {
        const id = (
          await db.query("SELECT nextval(pg_get_serial_sequence('service_quotes','id'))::int AS id")
        ).rows[0].id;
        await db.query(
          "SELECT set_config('hua.quote_v3_write','on',true), set_config('hua.quote_v3_reserved_id',$1,true)",
          [String(id)],
        );
        await db.query(
          `INSERT INTO service_quotes SELECT (jsonb_populate_record(NULL::service_quotes,
          to_jsonb(q)||jsonb_build_object('id',$1::int,'dedupe',$2::text))).*
          FROM service_quotes q WHERE id=$3`,
          [id, `fictional-native-commit-${id}`, stored.bundle.quote.id],
        );
        await db.query("COMMIT");
      } finally {
        await db.query("ROLLBACK");
      }
    },
    "23514",
    /Incomplete quote private rows/,
  );
  console.log("PASS independent node-postgres native COMMIT rejects half quote with zero writes");
  const known = await f.cost(); // 5 * ceil(1 * 10000 / 60) + 4 * 0 = 835.
  await (
    await import("../helpers/quote-cost-sql-review")
  ).quoteCostSQLReview(
    f,
    db,
    known,
    (req, input) => insertQuoteV3CatalogLinks(p, req, input),
    rawCost,
  );
  function complete(bundle: Bundle, source = known, amount = 835) {
    Object.assign(bundle.lines[0].cost, {
      completeness: "complete",
      costVersion: source.row.id,
      definitionDigest: source.digest,
      scenarioKey: source.definition.scenarioKey,
      unitCostMinor: amount,
      lineCostMinor: amount * bundle.quote.lines[0].quantity,
      missing: [],
    });
  }
  await f.transaction(async (req) => {
    const bundle = await f.reserved(req);
    complete(bundle);
    await f.save(req, bundle);
    await insertQuoteV3CatalogLinks(p, req, bundle);
    const ids = await insertQuoteV3Costs(p, req, bundle);
    const row = await p.db.findOne({
      collection: "service-quote-cost-snapshots",
      req,
      where: { id: { equals: ids[0] } },
    });
    assert.ok(row);
    assert.deepEqual(Reflect.get(row, "definition"), known.definition);
    assert.deepEqual(Reflect.get(row, "snapshot"), bundle.lines[0].cost);
    assert.equal(Reflect.get(row, "costVersion"), known.row.id);
  });
  const zero = await f.cost({
    labor: Object.fromEntries(
      ["presale", "preparation", "travel-wait", "onsite", "aftercare"].map((k) => [
        k,
        { minutes: 0, hourlyMinor: 0 },
      ]),
    ),
  });
  await f.transaction(async (req) => {
    const bundle = await f.reserved(req);
    complete(bundle, zero, 0);
    await f.save(req, bundle);
    await insertQuoteV3CatalogLinks(p, req, bundle);
    await insertQuoteV3Costs(p, req, bundle);
  });
  console.log(
    "PASS complete 835/1670 and explicit known zero pin actual normalized component definitions",
  );
  const incomplete = await f.cost({ labor: null });
  const unicode = await f.cost({
    expenses: {
      ...zero.definition.expenses,
      transport: { kind: "amount", minor: 0, reason: 'Fictional "quote" \\ slash\n中文😀' },
    },
  });
  await db.query(
    `UPDATE catalog_cost_versions SET
    definition=jsonb_set(definition,'{labor,presale,minutes}','1.0'::jsonb),revision=revision+1 WHERE id=$1`,
    [unicode.row.id],
  );
  await f.transaction(async (req) => {
    const bundle = await f.reserved(req);
    complete(bundle, unicode);
    await f.save(req, bundle);
    await insertQuoteV3CatalogLinks(p, req, bundle);
    await insertQuoteV3Costs(p, req, bundle);
  });
  console.log("PASS JS/SQL definition digest agrees for JSONB key order, 1.0, escapes and Unicode");
  const foreign = await p.create({
    collection: "teams",
    data: { name: "Fictional foreign costs" },
  });
  for (const mutate of [
    (b: Bundle) => {
      b.teamID = foreign.id;
    },
    (b: Bundle) => {
      b.lines[0].reference.priceDefinitionDigest = "e".repeat(64);
    },
    (b: Bundle) => {
      b.lines[0].reference.capabilityDefinitionDigest = "f".repeat(64);
    },
  ])
    await denied(() =>
      f.transaction(async (req) => {
        const bundle = await f.reserved(req);
        await f.save(req, bundle);
        await insertQuoteV3CatalogLinks(p, req, bundle);
        mutate(bundle);
        await insertQuoteV3Costs(p, req, bundle);
      }),
    );
  const sources = [
    incomplete,
    await f.cost({ teamID: foreign.id }),
    await f.cost({ currency: "USD" }),
    await f.cost({ unit: "per-hour" }),
    await f.cost({ scopeRevision: "c".repeat(64) }),
    await f.cost({ subjectID: f.admin.id }),
    await f.cost({ productKey: "sh-driving-assistance", actionCode: "driving-materials" }),
  ];
  // Each target exists; all run on a fresh quote before a valid cost can cause uniqueness masking.
  for (const source of sources)
    await denied(() =>
      f.transaction(async (req) => {
        const bundle = await f.reserved(req);
        complete(bundle, source, source === incomplete ? 0 : 835);
        await f.save(req, bundle);
        await insertQuoteV3CatalogLinks(p, req, bundle);
        await insertQuoteV3Costs(p, req, bundle);
      }),
    );
  for (const raw of [false, true])
    for (const mutate of [
      (b: Bundle) => {
        b.lines[0].cost.unitCostMinor = 0;
      },
      (b: Bundle) => {
        b.lines[0].cost.currency = "USD";
      },
      (b: Bundle) => {
        b.lines[0].cost.scopeRevision = "e".repeat(64);
      },
      (b: Bundle) => {
        b.lines[0].lineId = "22345678-1234-4234-8234-123456789abc";
      },
    ])
      await denied(() =>
        f.transaction(async (req) => {
          const bundle = await f.reserved(req);
          await f.save(req, bundle);
          await insertQuoteV3CatalogLinks(p, req, bundle);
          mutate(bundle);
          if (raw) await rawCost(req, bundle);
          else await insertQuoteV3Costs(p, req, bundle);
        }),
      );
  for (const mutate of [
    (b: Bundle) => {
      b.lines[0].cost.definitionDigest = "d".repeat(64);
    },
    (b: Bundle) => {
      b.lines[0].cost.lineCostMinor = 1671;
    },
    (b: Bundle) => {
      b.lines = [];
    },
    (b: Bundle) => {
      b.lines.push(structuredClone(b.lines[0]));
    },
  ])
    await denied(() =>
      f.transaction(async (req) => {
        const bundle = await f.reserved(req);
        complete(bundle);
        await f.save(req, bundle);
        await insertQuoteV3CatalogLinks(p, req, bundle);
        mutate(bundle);
        await insertQuoteV3Costs(p, req, bundle);
      }),
    );
  for (const source of sources)
    await denied(() =>
      f.transaction(async (req) => {
        const bundle = await f.reserved(req);
        complete(bundle, source, source === incomplete ? 0 : 835);
        await f.save(req, bundle);
        await insertQuoteV3CatalogLinks(p, req, bundle);
        await rawCost(req, bundle, source.definition);
      }),
    );
  await denied(() =>
    f.transaction(async (req) => {
      const bundle = await f.reserved(req);
      complete(bundle);
      await f.save(req, bundle);
      await insertQuoteV3CatalogLinks(p, req, bundle);
      await rawCost(req, bundle, { ...known.definition, labor: null });
    }),
  );
  console.log(
    "PASS API and independent SQL reject unknown-as-zero, wrong targets/definition/line/currency/scope",
  );
  const large = await f.cost({
    labor: zero.definition.labor,
    expenses: {
      ...zero.definition.expenses,
      supplier: { kind: "amount", minor: 300000000, reason: null },
    },
  });
  for (const raw of [false, true])
    await denied(() =>
      f.transaction(async (req) => {
        const bundle = await f.reserved(req);
        for (const lineId of [
          "22345678-1234-4234-8234-123456789abc",
          "32345678-1234-4234-8234-123456789abc",
        ]) {
          bundle.quote.lines.push({ ...structuredClone(bundle.quote.lines[0]), lineId });
          bundle.lines.push({ ...structuredClone(bundle.lines[0]), lineId });
        }
        bundle.quote.totalMinor = 60000;
        bundle.quote.contractFingerprint = quoteContractFingerprintV3(bundle.quote);
        await f.save(req, bundle);
        await insertQuoteV3CatalogLinks(p, req, bundle);
        for (const line of bundle.lines.slice(0, 2)) {
          const single = { ...bundle, lines: [line] };
          complete(single, large, 300000000);
        }
        if (raw)
          for (const line of bundle.lines)
            await rawCost(
              req,
              { ...bundle, lines: [line] },
              line.cost.costVersion ? large.definition : null,
            );
        else await insertQuoteV3Costs(p, req, bundle);
      }),
    );
  console.log(
    "PASS unknown third line cannot hide known subtotal overflow at deferred constraint check",
  );
  await denied(() => f.transaction((req) => insertQuoteV3Costs(p, req, stored.bundle)));
  await denied(() => insertQuoteV3Costs(p, {} as PayloadRequest, stored.bundle));
  for (const run of [
    () => p.find({ collection: "service-quote-cost-snapshots" }),
    () => p.count({ collection: "service-quote-cost-snapshots" }),
    () => p.findDistinct({ collection: "service-quote-cost-snapshots", field: "lineId" }),
    () => p.findByID({ collection: "service-quote-cost-snapshots", id: stored.id }),
    () =>
      p.findByID({
        collection: "service-quote-cost-snapshots",
        id: stored.id,
        select: { snapshot: false },
      }),
    () =>
      p.update({
        collection: "service-quote-cost-snapshots",
        id: stored.id,
        data: { lineId: "changed" },
      }),
    () => p.delete({ collection: "service-quote-cost-snapshots", id: stored.id }),
    () => p.findVersions({ collection: "service-quote-cost-snapshots" }),
  ])
    await denied(run);
  for (const statement of [
    "UPDATE service_quote_cost_snapshots SET line_id='changed'",
    "UPDATE service_quote_cost_snapshots SET id=id+10000",
    "UPDATE service_quote_cost_snapshots SET quote_id=quote_id+1",
    "UPDATE service_quote_cost_snapshots SET snapshot='{}'::jsonb",
    "UPDATE service_quote_cost_snapshots SET definition='{}'::jsonb",
    "DELETE FROM service_quote_cost_snapshots",
    "TRUNCATE service_quote_cost_snapshots",
    "TRUNCATE service_quotes CASCADE",
    "DELETE FROM catalog_cost_versions WHERE id=" + known.row.id,
  ])
    await denied(() => db.query(statement));
  const privateRows = await databaseFingerprints(db);
  for (const path of [
    "service-quote-cost-snapshots",
    `service-quote-cost-snapshots/${stored.id}`,
    `service-quote-cost-snapshots/${stored.id}/versions`,
    "service-quote-cost-snapshots?depth=3&select[snapshot]=true",
  ])
    for (const method of ["GET", "POST", "PATCH", "DELETE"]) {
      const response = await handleEndpoints({
        config: p.config,
        request: new Request(`http://localhost/api/${path}`, { method }),
      });
      assert.equal(response.status, 501, "Payload endpoints:false must reject every private route");
      const body = await response.text();
      assert.ok(!body.includes(known.digest));
      assert.ok(!body.includes('"snapshot"'));
    }
  assert.deepEqual(await databaseFingerprints(db), privateRows);
  console.log(
    "PASS actual Payload REST handler has no private CRUD/relationship/history endpoints",
  );
  await denied(async () => {
    await db.query("BEGIN");
    try {
      await migration.down({ db: { execute: (sql: string) => db.query(sql) } } as never);
    } finally {
      await db.query("ROLLBACK");
    }
  });
  console.log(
    "PASS generic LocalAPI, selection/history, immutable keys/source/body, delete/TRUNCATE/nonempty down",
  );
  const before = structuredClone(stored.bundle);
  complete(before);
  const after = structuredClone(before);
  after.lines[0].cost.unitCostMinor = 836;
  after.lines[0].cost.lineCostMinor = 1672;
  assert.notEqual(quoteV3PrivateDigest(before), quoteV3PrivateDigest(after));
  assert.equal(quoteContractFingerprintV3(before.quote), quoteContractFingerprintV3(after.quote));
  assert.equal(
    (await p.findByID({ collection: "service-quotes", id: f.f.quote.id })).internalCostMinor,
    1234,
  );
  console.log(
    "PASS cost-only changes private digest, fixed public fingerprint and old cost read stay unchanged",
  );
} finally {
  await payload?.destroy?.();
  await db.end();
}
process.exit(0);

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import pg from "pg";
import type { MigrateUpArgs } from "@payloadcms/db-postgres";
import type { PayloadRequest } from "payload";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { businessCase } from "../helpers/customer-business-fixture";
import { quoteV3ContractFixture } from "../helpers/quote-v3-contract-fixture";
import { quoteContractFingerprintV3 } from "../../src/lib/quote-v3-contract";
const target = assertCrmTarget(process.env.DATABASE_URL ?? "");
assert.equal(process.env.HUA_QUOTE_SNAPSHOT_RUN_ID, process.env.HUA_CRM_RESTORE_RUN_ID);
assert.match(process.env.HUA_QUOTE_SNAPSHOT_RUN_ID ?? "", /^[a-f0-9]{32}$/);
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let payload: Awaited<ReturnType<typeof import("payload").getPayload>> | undefined;
try {
  // This suite owns the predecessor B03/B04a schema; current B04b is tested separately.
  await (
    await import("../../src/migrations/20261209_140000_quote_v3_evidence")
  ).down({ db: { execute: (s: string) => db.query(s) } } as never);
  // This suite characterizes B03's predecessor schema; B04 current-schema commit rules
  // and upgrade refusal run separately in quote-snapshot-private(-upgrade).
  await (
    await import("../../src/migrations/20261209_110000_quote_v3_cost_storage")
  ).down({
    db: { execute: (statement: string) => db.query(statement) },
  } as never);
  const columns = (
    await db.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name='service_quotes'",
    )
  ).rows.map((row) => row.column_name);
  for (const name of ["contract_schema", "contract_fingerprint", "terms_revision", "terms_source"])
    assert.ok(columns.includes(name), `public storage migration must create ${name}`);
  execFileSync(process.execPath, ["node_modules/payload/bin.js", "migrate"], {
    env: { ...process.env, APP_ENV: "migration-test" },
    stdio: "inherit",
  });
  const { getPayload, createLocalReq } = await import("payload");
  const p = (payload = await getPayload({
    config: (await import("../../src/payload.config")).default,
  }));
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional snapshot storage admin",
      email: `${randomUUID()}@example.invalid`,
      password: randomUUID(),
      role: "admin",
      active: true,
    },
  });
  const f = await businessCase(p, admin);
  const old2 = await p.create({
    collection: "service-quotes",
    data: {
      serviceCase: f.c.id,
      createdBy: admin.id,
      dedupe: randomUUID(),
      revision: 2,
      status: "draft",
      title: "Fictional old format two",
      scope: "Old scope",
      included: "Old included",
      excluded: "Old excluded",
      terms: "Old terms",
      currency: "CNY",
      lines: [{ label: "Old help", quantity: 1, unitMinor: 10000 }],
      lineFormat: 2,
      totalMinor: 10000,
      internalCostMinor: 1234,
      expiresAt: "2027-01-01T00:00:00.000Z",
    },
  });
  const migration = await import("../../src/migrations/20261209_080026_quote_v3_public_storage");
  const args = {
    db: { execute: (statement: string) => db.query(statement) },
  } as unknown as MigrateUpArgs;
  const { id: historySourceID, ...historyData } = old2;
  void historySourceID;
  const historical = await p.create({
    collection: "service-quotes",
    data: {
      ...historyData,
      serviceCase: f.c.id,
      createdBy: admin.id,
      dedupe: randomUUID(),
      title: "Fictional historical pre-range value",
    },
  });
  await migration.down(args);
  await db.query("UPDATE service_quotes SET line_format=2.5 WHERE id=$1", [historical.id]);
  const beforeUpgrade = await databaseFingerprints(db);
  for (let index = 0; index < 2; index++) {
    await migration.up(args);
    assert.deepEqual(await databaseFingerprints(db, beforeUpgrade), beforeUpgrade);
    if (index === 0) await migration.down(args);
  }
  assert.equal(
    Number(
      (await db.query("SELECT line_format FROM service_quotes WHERE id=$1", [historical.id]))
        .rows[0].line_format,
    ),
    2.5,
  );
  const legacy = await p.findByID({ collection: "service-quotes", id: f.quote.id, depth: 0 });
  assert.equal(legacy.totalMinor, 10000);
  assert.equal(legacy.internalCostMinor, 1234);
  assert.equal(legacy.contractFingerprint, null);
  assert.equal((await p.findByID({ collection: "service-quotes", id: old2.id })).lineFormat, 2);
  console.log("PASS empty up, previous-schema rows, repeated up/down and old 1/2 fingerprints");
  const { quoteV3StorageToken } = await import("../../src/cms/business/quote-v3-trusted");
  const { reserveQuoteV3ID, insertQuoteV3Stored, readQuoteV3Stored } =
    await import("../../src/server/business/quote-v3-storage");
  async function transaction<T>(fn: (req: PayloadRequest) => Promise<T>, commit = false) {
    const transactionID = await p.db.beginTransaction({ isolationLevel: "read committed" });
    assert.ok(transactionID);
    const req = await createLocalReq(
      {
        req: { transactionID },
        context: { quoteV3StorageToken, quoteV3StorageTransactionID: transactionID },
      },
      p,
    );
    try {
      const result = await fn(req);
      if (commit) await p.db.commitTransaction(transactionID);
      else await p.db.rollbackTransaction(transactionID);
      return result;
    } catch (error) {
      await p.db.rollbackTransaction(transactionID);
      throw error;
    }
  }
  async function denied(fn: () => Promise<unknown>, status?: number) {
    const before = await databaseFingerprints(db);
    await assert.rejects(fn, (error: unknown) =>
      status ? (error as { status: number }).status === status : true,
    );
    assert.deepEqual(
      await databaseFingerprints(db),
      before,
      "rejection must leave every table unchanged",
    );
  }
  async function reserved(req: PayloadRequest) {
    const quote = quoteV3ContractFixture();
    quote.id = await reserveQuoteV3ID(p, req);
    quote.serviceCase = f.c.id;
    quote.contractFingerprint = quoteContractFingerprintV3(quote);
    return quote;
  }
  const metadata = () => ({ createdBy: admin.id, dedupe: randomUUID() });
  const stored = await transaction(async (req) => {
    const quote = await reserved(req);
    const saved = await insertQuoteV3Stored(p, req, quote, metadata());
    assert.equal(saved.id, quote.id);
    assert.deepEqual(saved, quote);
    assert.deepEqual(await readQuoteV3Stored(p, req, quote.id), quote);
    return saved;
  }, true);
  const actual = (
    await db.query(
      "SELECT id,contract_fingerprint,internal_cost_minor FROM service_quotes WHERE id=$1",
      [stored.id],
    )
  ).rows[0];
  assert.equal(actual.id, stored.id);
  assert.equal(actual.contract_fingerprint, stored.contractFingerprint);
  assert.equal(actual.internal_cost_minor, null);
  assert.equal(quoteContractFingerprintV3(stored), stored.contractFingerprint);
  console.log("PASS actual serial reservation, adapter customID, historical contract round trip");
  await denied(
    () => transaction((req) => reserveQuoteV3ID(p, { ...req, transactionID: undefined })),
    503,
  );
  await denied(
    () =>
      transaction((req) =>
        reserveQuoteV3ID(p, {
          ...req,
          context: { ...req.context, quoteV3StorageToken: undefined },
        }),
      ),
    503,
  );
  await denied(
    () =>
      transaction((req) =>
        reserveQuoteV3ID(p, {
          ...req,
          context: { ...req.context, quoteV3StorageToken: Symbol("quote-v3-storage") },
        }),
      ),
    503,
  );
  const purpose = process.env.HUA_QUOTE_SNAPSHOT_RUN_ID;
  try {
    process.env.HUA_QUOTE_SNAPSHOT_RUN_ID =
      "a".repeat(32) === purpose ? "b".repeat(32) : "a".repeat(32);
    await denied(() => transaction((req) => reserveQuoteV3ID(p, req)), 503);
  } finally {
    process.env.HUA_QUOTE_SNAPSHOT_RUN_ID = purpose;
  }
  const database = target.pathname.slice(1);
  try {
    await db.query(`COMMENT ON DATABASE "${database}" IS 'wrong-actual-owner'`);
    await denied(() => transaction((req) => reserveQuoteV3ID(p, req)), 503);
  } finally {
    await db.query(`COMMENT ON DATABASE "${database}" IS 'hua-crm-restore:${purpose}'`);
  }
  console.log(
    "PASS missing transaction, forged token, wrong purpose and wrong actual database identity",
  );
  for (const select of [
    undefined,
    { id: true },
    { title: true, lines: true },
    { lineFormat: false },
  ] as const)
    await denied(
      () => p.findByID({ collection: "service-quotes", id: stored.id, depth: 0, select }),
      503,
    );
  const hidden = await p.find({
    collection: "service-quotes",
    where: { id: { equals: stored.id } },
    depth: 0,
  });
  assert.equal(hidden.docs.length, 0);
  assert.equal(hidden.totalDocs, 0);
  assert.equal(
    (await p.count({ collection: "service-quotes", where: { id: { equals: stored.id } } }))
      .totalDocs,
    0,
  );
  for (const role of ["admin", "manager", "operations", "editor", "reviewer"] as const) {
    await denied(
      () =>
        p.create({
          collection: "service-quotes",
          user: { ...admin, role, collection: "staff" },
          data: { ...stored, status: "draft", dedupe: randomUUID(), createdBy: admin.id },
        }),
      503,
    );
    await denied(
      () => p.update({ collection: "service-quotes", id: stored.id, data: { title: "Changed" } }),
      503,
    );
  }
  console.log("PASS generic find/count/select/LocalAPI paths cannot expose or change format three");
  await denied(() =>
    transaction(async (req) => {
      const quote = await reserved(req);
      quote.id++;
      quote.contractFingerprint = quoteContractFingerprintV3(quote);
      return insertQuoteV3Stored(p, req, quote, metadata());
    }),
  );
  for (const change of [
    (q: ReturnType<typeof quoteV3ContractFixture>) => {
      q.lines = [];
    },
    (q: ReturnType<typeof quoteV3ContractFixture>) => {
      q.totalMinor = 0;
    },
    (q: ReturnType<typeof quoteV3ContractFixture>) => {
      q.contractFingerprint = "a".repeat(64);
    },
  ])
    await denied(() =>
      transaction(async (req) => {
        const quote = await reserved(req);
        change(quote);
        return insertQuoteV3Stored(p, req, quote, metadata());
      }),
    );
  const rollbackID = await transaction(async (req) => {
    const quote = await reserved(req);
    await insertQuoteV3Stored(p, req, quote, metadata());
    return quote.id;
  });
  assert.equal(
    (await db.query("SELECT id FROM service_quotes WHERE id=$1", [rollbackID])).rowCount,
    0,
  );
  console.log("PASS mismatched reserved ID, bad JSON/hash/amount and whole transaction rollback");
  async function rawMutation(statement: string) {
    await db.query("BEGIN");
    try {
      await db.query("SELECT set_config('hua.quote_v3_write','on',true)");
      await db.query(statement);
    } finally {
      await db.query("ROLLBACK");
    }
  }
  for (const mutation of [
    "title='Changed'",
    "lines='[]'::jsonb",
    "line_format=2",
    "contract_schema=2",
    "total_minor=0",
    "internal_cost_minor=0",
    "revision=revision+1",
    "id=id+10000",
    "dedupe='changed'",
    "service_case_id=service_case_id+1",
  ])
    await denied(() => rawMutation(`UPDATE service_quotes SET ${mutation} WHERE id=${stored.id}`));
  await denied(() => db.query("DELETE FROM service_quotes WHERE id=$1", [stored.id]));
  await denied(() => rawMutation("TRUNCATE service_quotes CASCADE"));
  await denied(
    () =>
      p.update({
        collection: "service-quotes",
        id: old2.id,
        data: { lineFormat: 3, contractSchema: 3 },
      }),
    503,
  );
  await denied(() =>
    transaction(async (req) => {
      const quote = await reserved(req);
      const { id: unused, ...data } = quote;
      void unused;
      return p.db.create({
        collection: "service-quotes",
        customID: quote.id,
        data: { ...data, ...metadata(), status: "draft" },
        req,
      });
    }),
  );
  await denied(() =>
    rawMutation("UPDATE service_quotes SET contract_schema=3 WHERE id=" + old2.id),
  );
  await denied(async () => {
    await db.query("BEGIN");
    try {
      await migration.down(args);
    } finally {
      await db.query("ROLLBACK");
    }
  });
  await transaction(async (req) => {
    const updated = await p.update({
      collection: "service-quotes",
      id: stored.id,
      req,
      data: { status: "sent" },
    });
    assert.equal(updated.status, "sent");
    assert.equal(updated.contractFingerprint, stored.contractFingerprint);
  });
  assert.equal(
    (await db.query("SELECT status FROM service_quotes WHERE id=$1", [stored.id])).rows[0].status,
    "draft",
  );
  assert.deepEqual(
    await databaseFingerprints(db, beforeUpgrade).then((rows) =>
      rows.filter((row) => row.table !== "service_quotes"),
    ),
    beforeUpgrade.filter((row) => row.table !== "service_quotes"),
  );
  console.log(
    "PASS SQL immutability, no upgrade/downgrade, delete/truncate and nonempty down protection",
  );
  await (
    await import("../helpers/quote-snapshot-links")
  ).checkQuoteSnapshotLinks({
    p,
    db,
    quote: stored,
    adminID: admin.id,
    inquiryID: f.inquiry.id,
    transaction,
    denied,
  });
  await (
    await import("../helpers/quote-snapshot-boundaries")
  ).checkQuoteSnapshotBoundaries({
    p,
    db,
    quote: stored,
    legacy: f.quote,
    adminID: admin.id,
    transaction,
    denied,
  });
} finally {
  await payload?.destroy?.();
  await db.end();
}

process.exit(0);

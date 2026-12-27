import { down as downDay } from "../../src/migrations/20261226_143000_finance_outflow_day";
import { down as downCommission } from "../../src/migrations/20261226_073000_finance_commission";
import { down as downSegments } from "../../src/migrations/20261225_223000_finance_service_evidence";
import { down as downRecoveries } from "../../src/migrations/20261225_200000_finance_refund_reversals";
import {
  down as downOutflows,
  outflowTables,
} from "../../src/migrations/20261223_210000_finance_outflows";
import { down as downReconciliation } from "../../src/migrations/20261221_120000_finance_reconciliation";
import { down as downTransfers } from "../../src/migrations/20261221_080000_finance_transfers";
import { down as downAmendments } from "../../src/migrations/20261220_230000_finance_amendments";
import { down as downAdjustments } from "../../src/migrations/20261220_220000_finance_adjustments";
import { down as downAllocations } from "../../src/migrations/20261220_200000_finance_allocations";
import { down as downPayments } from "../../src/migrations/20261220_180000_finance_payments";
import { down as downConfirm } from "../../src/migrations/20261220_160000_finance_confirm";
import { down as downTerms } from "../../src/migrations/20261220_140000_finance_terms";
import { createHmac, randomUUID } from "node:crypto";
import type { Payload } from "payload";
import { readDeliveryTransaction } from "../../src/server/delivery/transaction";
import { deliveryContext } from "../../src/server/delivery/resource-transaction";
import { paymentGate } from "../../src/server/delivery/payment-gate";
import { financeStorage } from "../../src/server/finance/storage";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import type { MigrateDownArgs } from "@payloadcms/db-postgres";
import pg from "pg";
import {
  assertRestoreRunner,
  captureCrmAccessRestore,
  restoreCrmAccess,
} from "../../scripts/lib/customer-access-restore.mjs";
import { down as downGrants } from "../../src/migrations/20261220_120000_finance_grants";
import { down as downIdentity } from "../../src/migrations/20261220_100000_finance_identity";
import { down } from "../../src/migrations/20261220_080000_finance_core";
import { databaseFingerprints } from "./database-fingerprints";

export async function downgrade(db: pg.Client) {
  await down({
    db: { execute: (statement: string) => db.query(statement) },
  } as unknown as MigrateDownArgs);
}

export async function downgradeIdentity(db: pg.Client) {
  await downIdentity({
    db: { execute: (statement: string) => db.query(statement) },
  } as unknown as MigrateDownArgs);
}

export async function downgradeGrants(db: pg.Client) {
  await downGrants({
    db: { execute: (statement: string) => db.query(statement) },
  } as unknown as MigrateDownArgs);
}
export async function downgradeTerms(db: pg.Client) {
  await downTerms({
    db: { execute: (statement: string) => db.query(statement) },
  } as unknown as MigrateDownArgs);
}
export async function downgradeConfirm(db: pg.Client) {
  await downConfirm({
    db: { execute: (statement: string) => db.query(statement) },
  } as unknown as MigrateDownArgs);
}
export async function downgradePayments(db: pg.Client) {
  await downPayments({
    db: { execute: (statement: string) => db.query(statement) },
  } as unknown as MigrateDownArgs);
}
export async function downgradeAllocations(db: pg.Client) {
  await downAllocations({
    db: { execute: (statement: string) => db.query(statement) },
  } as unknown as MigrateDownArgs);
}
export async function downgradeAdjustments(db: pg.Client) {
  await downAdjustments({
    db: { execute: (statement: string) => db.query(statement) },
  } as unknown as MigrateDownArgs);
}
export async function downgradeAmendments(db: pg.Client) {
  await downAmendments({
    db: { execute: (statement: string) => db.query(statement) },
  } as unknown as MigrateDownArgs);
}
export async function downgradeReconciliation(db: pg.Client) {
  await downReconciliation({
    db: { execute: (statement: string) => db.query(statement) },
  } as unknown as MigrateDownArgs);
}
export async function downgradeTransfers(db: pg.Client) {
  await downTransfers({
    db: { execute: (statement: string) => db.query(statement) },
  } as unknown as MigrateDownArgs);
}
export async function downgradeOutflows(db: pg.Client) {
  await downOutflows({
    db: { execute: (statement: string) => db.query(statement) },
  } as unknown as MigrateDownArgs);
}

export function migrateFinance() {
  execFileSync(
    process.execPath,
    [
      "--import",
      "./tests/helpers/customer-acceptance-transport.mjs",
      "node_modules/payload/bin.js",
      "migrate",
    ],
    { env: { ...process.env, APP_ENV: "migration-test" }, stdio: "inherit", timeout: 120000 },
  );
}

export async function upgrade(
  db: pg.Client,
  identityOnly:
    | "outflow"
    | "empty"
    | boolean
    | "grants"
    | "terms"
    | "confirm"
    | "payments"
    | "allocate"
    | "corrections"
    | "transfer"
    | "amendment" = false,
) {
  const steps = [
    [
      "20261226_143000_finance_outflow_day",
      (client: pg.Client) =>
        downDay({
          db: { execute: (statement: string) => client.query(statement) },
        } as unknown as MigrateDownArgs),
    ],
    [
      "20261226_073000_finance_commission",
      (client: pg.Client) =>
        downCommission({
          db: { execute: (statement: string) => client.query(statement) },
        } as unknown as MigrateDownArgs),
    ],
    [
      "20261225_223000_finance_service_evidence",
      (client: pg.Client) =>
        downSegments({
          db: { execute: (statement: string) => client.query(statement) },
        } as unknown as MigrateDownArgs),
    ],
    [
      "20261225_200000_finance_refund_reversals",
      (client: pg.Client) =>
        downRecoveries({
          db: { execute: (statement: string) => client.query(statement) },
        } as unknown as MigrateDownArgs),
    ],
    ["20261223_210000_finance_outflows", downgradeOutflows],
    ["20261221_120000_finance_reconciliation", downgradeReconciliation],
    ["20261221_080000_finance_transfers", downgradeTransfers],
    ["20261220_230000_finance_amendments", downgradeAmendments],
    ["20261220_220000_finance_adjustments", downgradeAdjustments],
    ["20261220_200000_finance_allocations", downgradeAllocations],
    ["20261220_180000_finance_payments", downgradePayments],
    ["20261220_160000_finance_confirm", downgradeConfirm],
    ["20261220_140000_finance_terms", downgradeTerms],
    ["20261220_120000_finance_grants", downgradeGrants],
    ["20261220_100000_finance_identity", downgradeIdentity],
    ["20261220_080000_finance_core", downgrade],
  ] as const;
  const last =
    typeof identityOnly === "string"
      ? {
          outflow: 0,
          empty: 11,
          transfer: 2,
          amendment: 3,
          corrections: 4,
          allocate: 5,
          payments: 6,
          confirm: 7,
          terms: 8,
          grants: 9,
        }[identityOnly]
      : identityOnly
        ? 10
        : 11;
  const selected = steps.slice(0, last + 5);
  const names = selected.map(([name]) => name);
  await db.query("BEGIN");
  try {
    for (const [, step] of selected) await step(db);
    assert.equal(
      (await db.query("DELETE FROM payload_migrations WHERE name=ANY($1)", [names])).rowCount,
      names.length,
    );
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
  const old = (await databaseFingerprints(db)).filter((r) => r.table !== "payload_migrations");
  if (identityOnly === "outflow") {
    assert.ok(old.some((r) => r.table === "finance_receipts" && Number(r.count) > 0));
    assert.ok(!old.some((r) => r.table === "finance_outflows"));
  } else if (identityOnly === "empty") {
    assert.ok(
      !old.some(
        (r) =>
          r.table.startsWith("finance_") || (r.table === "service_cases" && Number(r.count) > 0),
      ),
    );
  } else if (identityOnly === "transfer") {
    assert.ok(old.some((r) => r.table === "finance_amendments" && Number(r.count) > 0));
    assert.ok(!old.some((r) => r.table.startsWith("finance_transfer")));
  } else if (identityOnly === "amendment") {
    assert.ok(old.some((r) => r.table === "finance_allocations" && Number(r.count) > 0));
    assert.ok(!old.some((r) => r.table.startsWith("finance_amendment")));
  } else if (identityOnly === "corrections") {
    assert.ok(old.some((r) => r.table === "finance_allocations" && Number(r.count) > 0));
    assert.ok(!old.some((r) => r.table.startsWith("finance_adjustment")));
  } else if (identityOnly === "allocate") {
    assert.ok(old.some((r) => r.table === "finance_payment_roots" && Number(r.count) > 0));
    assert.ok(!old.some((r) => r.table.startsWith("finance_allocation")));
  } else if (identityOnly === "payments") {
    assert.ok(old.some((r) => r.table === "finance_grants" && Number(r.count) > 0));
    assert.ok(!old.some((r) => r.table === "finance_payments"));
  } else if (identityOnly === "confirm") {
    assert.ok(old.some((r) => r.table === "finance_terms" && Number(r.count) > 0));
    assert.ok(!old.some((r) => r.table === "finance_term_bindings"));
  } else if (identityOnly === "terms") {
    assert.ok(old.some((r) => r.table === "service_quotes" && Number(r.count) > 0));
    assert.ok(!old.some((r) => r.table === "finance_terms"));
  } else if (identityOnly === "grants") {
    assert.ok(old.some((r) => r.table === "finance_staff_bindings"));
    assert.ok(old.some((r) => r.table === "staff" && Number(r.count) > 0));
    assert.ok(!old.some((r) => r.table === "finance_roster"));
  } else if (identityOnly) {
    assert.ok(old.some((r) => r.table === "staff" && Number(r.count) > 0));
    assert.ok(!old.some((r) => r.table === "finance_staff_bindings"));
    assert.ok(old.some((r) => r.table === "finance_receipts"));
  } else {
    assert.ok(old.some((r) => r.table === "service_quote_v3_receipts" && Number(r.count) > 0));
    assert.ok(!old.some((r) => r.table.startsWith("finance_")));
  }
  const migrate = migrateFinance;
  migrate();
  assert.deepEqual(await databaseFingerprints(db, old), old);
  const first = await databaseFingerprints(db);
  const added = [...outflowTables, "finance_outflow_reads"];
  assert.equal(first.filter((r) => r.table.startsWith("finance_")).length, 30 + added.length);
  for (const name of added) assert.equal(first.find((r) => r.table === name)?.count, "0");
  migrate();
  assert.deepEqual(await databaseFingerprints(db), first);
}

export async function restore(db: pg.Client) {
  const { sourceURL, runID } = await assertRestoreRunner();
  const target = new URL(sourceURL);
  target.pathname = "/" + process.env.HUA_FINANCE_RESTORE_DB;
  const root = resolve(".local/crm-access-restore-" + runID);
  await mkdir(root, { mode: 0o700 });
  await mkdir(join(root, "source-media"), { mode: 0o700 });
  const input = { sourceURL, targetURL: target.toString(), runID, root };
  const proof = await captureCrmAccessRestore(input);
  await restoreCrmAccess(input, proof);
  const copy = new pg.Client({ connectionString: input.targetURL });
  try {
    await copy.connect();
    const restored = await databaseFingerprints(copy);
    assert.deepEqual(restored, await databaseFingerprints(db));
    assert.equal(
      (await copy.query("SELECT finance_storage_owner($1,2) AS owned", [runID])).rows[0].owned,
      false,
    );
    await assert.rejects(copy.query("DELETE FROM finance_events"), /owned transaction/);
    return restored;
  } finally {
    await copy.end();
  }
}

export async function verifyFixtureExclusion(p: Payload, db: pg.Client) {
  const keys = ["HUA_FINANCE_SOURCE", "HUA_FINANCE_PURPOSE", "HUA_FINANCE_STORAGE_RUN_ID"];
  const saved = keys.map((key) => [key, process.env[key]!] as const);
  const name = process.env.HUA_CRM_RESTORE_SOURCE_DB!;
  const token = process.env.HUA_FINANCE_STORAGE_RUN_ID!;
  assert.match(name, /^hua_crm_test_[a-f0-9]{32}$/);
  assert.match(token, /^[a-f0-9]{32}$/);
  const target = {
    caseID: 1,
    itemID: 1,
    quoteID: 1,
    quoteRevision: 1,
    lineId: randomUUID(),
    contractFingerprint: "a".repeat(64),
  };
  const proof = { ...target, state: "verified", validUntil: "2030-01-01T00:00:00.000Z" };
  const signature = createHmac("sha256", p.secret)
    .update(JSON.stringify(["delivery-fixture-v1", token, proof]))
    .digest("hex");
  const read = () =>
    readDeliveryTransaction(p, async (req) =>
      paymentGate(await deliveryContext(p, req, true), target, "2026-12-20T00:00:00.000Z"),
    );
  await db.query(
    "CREATE TABLE fixture_delivery_clearance(id serial PRIMARY KEY,item_id integer,body text,signature text)",
  );
  try {
    await db.query(
      "INSERT INTO fixture_delivery_clearance(item_id,body,signature) VALUES (1,$1,$2)",
      [JSON.stringify(proof), signature],
    );
    await assert.rejects(
      financeStorage(p, true, async () => true),
      /资金存储归属/,
    );
    await assert.rejects(read(), { status: 503 });
    for (const key of keys) delete process.env[key];
    assert.equal((await read()).payment, "pending");
    // Positive control: the exact same valid proof works only in the original delivery-only mode.
    await db.query(`ALTER DATABASE "${name}" RESET hua.finance_owner`);
    assert.equal((await read()).payment, "verified");
    Object.assign(process.env, Object.fromEntries(saved));
    await assert.rejects(read(), { status: 503 });
  } finally {
    Object.assign(process.env, Object.fromEntries(saved));
    await db.query(`ALTER DATABASE "${name}" SET hua.finance_owner TO '${token}'`);
    await db.query("DROP TABLE fixture_delivery_clearance");
  }
}

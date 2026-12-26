import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { MigrateDownArgs } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import type pg from "pg";
import { migrations } from "../../src/migrations";
import { confirmQuote } from "../../src/server/business/service";
import { confirmFixture } from "./customer-confirm-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteAcceptanceUpgrade(p: Payload, db: pg.Client) {
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fixture upgrade admin",
      email: randomUUID() + "@example.invalid",
      password: randomUUID(),
      role: "admin",
      active: true,
    },
  });
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  const old = await confirmFixture(p, admin);
  const original = JSON.stringify(old.input);
  const confirmed = await confirmQuote(p, old.customer.identity, JSON.parse(original));
  assert.deepEqual(confirmed, { case: old.c.id, quote: old.quote.id });
  const names = [
    "20261209_080026_quote_v3_public_storage",
    "20261209_110000_quote_v3_cost_storage",
    "20261209_140000_quote_v3_evidence",
    "20261212_040000_quote_v3_lifecycle_reasons",
    "20261215_153500_delivery_storage",
    "20261216_120000_delivery_parent",
    "20261216_210000_delivery_resources",
    "20261217_060000_delivery_execution",
    "20261217_080000_delivery_decisions",
    "20261217_120000_delivery_amendments",
    "20261217_160000_delivery_amendment_confirm",
    "20261220_200000_finance_allocations",
    "20261220_220000_finance_adjustments",
    "20261220_230000_finance_amendments",
    "20261221_080000_finance_transfers",
    "20261221_120000_finance_reconciliation",
    "20261223_210000_finance_outflows",
    "20261225_200000_finance_refund_reversals",
    "20261225_223000_finance_service_evidence",
    "20261226_073000_finance_commission",
    "20261226_143000_finance_outflow_day",
  ];
  const batch = migrations.filter((m) => names.includes(m.name));
  assert.deepEqual(
    batch.map((m) => m.name),
    names,
  );
  const adapter = {
    db: { execute: (statement: string) => db.query(statement) },
  } as unknown as MigrateDownArgs;
  // Reconstruct the immediately preceding catalog schema on this fresh, run-owned database.
  await db.query("BEGIN");
  try {
    for (const migration of batch.toReversed()) await migration.down(adapter);
    const removed = await db.query(
      "DELETE FROM payload_migrations WHERE name=ANY($1) RETURNING name",
      [names],
    );
    assert.deepEqual(removed.rows.map((r) => r.name).sort(), names);
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
  const history = (await databaseFingerprints(db)).filter((t) => t.table !== "payload_migrations");
  const oldCost = () =>
    db.query("SELECT internal_cost_minor FROM service_quotes WHERE id=$1", [old.quote.id]);
  assert.equal(Number((await oldCost()).rows[0].internal_cost_minor), 1234);
  assert.equal(history.find((t) => t.table === "customer_access_receipts")?.count, "1");
  assert.equal(
    history.some((t) => t.table === "service_quote_v3_receipts"),
    false,
  );
  function migrate() {
    execFileSync(
      process.execPath,
      [
        "--import",
        "./tests/helpers/customer-acceptance-transport.mjs",
        "node_modules/payload/bin.js",
        "migrate",
      ],
      {
        env: { ...process.env, APP_ENV: "migration-test" },
        stdio: "inherit",
      },
    );
  }
  migrate();
  assert.deepEqual(await databaseFingerprints(db, history), history);
  assert.deepEqual(
    (
      await db.query("SELECT name FROM payload_migrations WHERE name=ANY($1) ORDER BY name", [
        names,
      ])
    ).rows.map((r) => r.name),
    names,
  );
  const migrated = await databaseFingerprints(db);
  migrate();
  assert.deepEqual(await databaseFingerprints(db), migrated);
  assert.deepEqual(await confirmQuote(p, old.customer.identity, JSON.parse(original)), {
    ...confirmed,
    duplicate: true,
  });
  assert.equal(Number((await oldCost()).rows[0].internal_cost_minor), 1234);
  assert.deepEqual(await databaseFingerprints(db), migrated);
  console.log(
    "PASS B15 predecessor upgrades quote and delivery migrations, old columns/cost/receipt survive, second CLI migration and original five-field confirmation replay make zero writes",
  );
}

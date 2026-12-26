import * as outflowDay from "../../src/migrations/20261226_143000_finance_outflow_day";
import * as commission from "../../src/migrations/20261226_073000_finance_commission";
import * as segments from "../../src/migrations/20261225_223000_finance_service_evidence";
import * as recoveries from "../../src/migrations/20261225_200000_finance_refund_reversals";
import * as outflows from "../../src/migrations/20261223_210000_finance_outflows";
import * as reconcileFunds from "../../src/migrations/20261221_120000_finance_reconciliation";
import * as transferFunds from "../../src/migrations/20261221_080000_finance_transfers";
import * as amendedFunds from "../../src/migrations/20261220_230000_finance_amendments";
import * as adjustments from "../../src/migrations/20261220_220000_finance_adjustments";
import * as allocations from "../../src/migrations/20261220_200000_finance_allocations";
import * as amendmentConfirm from "../../src/migrations/20261217_160000_delivery_amendment_confirm";
import * as amendments from "../../src/migrations/20261217_120000_delivery_amendments";
import * as decisions from "../../src/migrations/20261217_080000_delivery_decisions";
import * as execution from "../../src/migrations/20261217_060000_delivery_execution";
import { sql, type MigrateDownArgs } from "@payloadcms/db-postgres";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import type { Payload, PayloadRequest } from "payload";
import type pg from "pg";
import { quoteConfirmFixture } from "./quote-confirm-fixture";
import { confirmQuoteV3 } from "../../src/server/customer/quote-v3-confirm";
import { executeSQL } from "../../src/server/db-types";
import { down } from "../../src/migrations/20261215_153500_delivery_storage";
import { down as removeParentGuard } from "../../src/migrations/20261216_120000_delivery_parent";
import { down as removeResources } from "../../src/migrations/20261216_210000_delivery_resources";
import { databaseFingerprints } from "./database-fingerprints";

export async function confirmedOrigin(p: Payload, db: pg.Client) {
  const f = await quoteConfirmFixture(p, false, true);
  await confirmQuoteV3(p, f.principal, f.body);
  const event = await db.query(
    "SELECT event_id FROM service_quote_v3_receipts WHERE customer_id=$1 AND operation_key=$2",
    [f.customer.account.id, f.body.key],
  );
  assert.equal(event.rowCount, 1);
  return {
    caseID: f.x.saved.case,
    quote: f.x.quote,
    staffID: f.x.f.operator.id,
    confirmation: event.rows[0].event_id as number,
  };
}

export async function downgradeDelivery(db: pg.Client) {
  const adapter = {
    db: { execute: (statement: string) => db.query(statement) },
  } as unknown as MigrateDownArgs;
  // The allocation detail now references the original item binding.
  await outflowDay.down(adapter);
  await commission.down(adapter);
  await segments.down(adapter);
  await recoveries.down(adapter);
  await outflows.down(adapter);
  await reconcileFunds.down(adapter);
  await transferFunds.down(adapter);
  await amendedFunds.down(adapter);
  await adjustments.down(adapter);
  await allocations.down(adapter);
  await amendmentConfirm.down(adapter);
  await amendments.down(adapter);
  await decisions.down(adapter);
  await execution.down(adapter);
  await removeResources(adapter);
  await removeParentGuard(adapter);
  await down(adapter);
}

export async function verifyDeliveryUpgrade(db: pg.Client) {
  const names = [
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
  await db.query("BEGIN");
  try {
    await downgradeDelivery(db);
    assert.equal(
      (await db.query("DELETE FROM payload_migrations WHERE name=ANY($1)", [names])).rowCount,
      names.length,
    );
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
  const before = (await databaseFingerprints(db)).filter((r) => r.table !== "payload_migrations");
  assert.ok(!before.some((r) => r.table.startsWith("delivery_")));
  assert.ok(before.some((r) => r.table === "service_quote_v3_receipts" && Number(r.count) > 0));
  const migrate = () =>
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
  migrate();
  assert.deepEqual(await databaseFingerprints(db, before), before);
  const first = await databaseFingerprints(db);
  assert.ok(first.some((r) => r.table === "finance_allocations"));
  migrate();
  assert.deepEqual(await databaseFingerprints(db), first);
  console.log(
    "PASS fresh, populated P2b predecessor and repeat migrations preserve original tables and confirmation receipts",
  );
}

// Test-only writer for storage constraints. Product itemization and current-owner checks belong to C04.
export async function insertDeliveryFixture(
  p: Payload,
  req: PayloadRequest,
  origin: Awaited<ReturnType<typeof confirmedOrigin>>,
  staffID: number,
  fault?: "duplicate-line" | "cross-case" | "wrong-quantity" | "missing-binding",
  otherCase?: number,
) {
  const session = await req.transactionID!;
  const { caseID, quote: q } = origin;
  const insert = async (statement: ReturnType<typeof sql>) =>
    Number((await executeSQL(p, session, statement)).rows[0].id);
  const batchID =
    await insert(sql`INSERT INTO delivery_batches(service_case_id,quote_id,quote_revision,contract_fingerprint,confirmation_event_id)
    VALUES(${caseID},${q.id},${q.revision},${q.contractFingerprint},${origin.confirmation}) RETURNING id`);
  for (const [index, line] of q.lines.entries()) {
    const item = sql`INSERT INTO delivery_items(batch_id,service_case_id,quote_id,line_id,quantity,unit)
      VALUES(${batchID},${caseID},${q.id},${line.lineId},${fault === "wrong-quantity" ? line.quantity + 1 : line.quantity},${line.unit}) RETURNING id`;
    const itemID = await insert(item);
    if (fault === "duplicate-line") await insert(item);
    if (fault === "missing-binding" && index === 0) continue;
    await executeSQL(
      p,
      session,
      sql`INSERT INTO delivery_bindings(batch_id,item_id,service_case_id,quote_id,line_id,quote_revision,contract_fingerprint)
      VALUES(${batchID},${itemID},${fault === "cross-case" ? otherCase : caseID},${q.id},${line.lineId},${q.revision},${q.contractFingerprint})`,
    );
  }
  const eventID =
    await insert(sql`INSERT INTO delivery_events(batch_id,service_case_id,staff_id,action)
    VALUES(${batchID},${caseID},${staffID},'itemize') RETURNING id`);
  return { batchID, eventID };
}

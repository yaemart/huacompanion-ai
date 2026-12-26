import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import type { DeliveryContext } from "../../src/server/delivery/resource-transaction";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";

await financePreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const token = process.env.HUA_FINANCE_STORAGE_RUN_ID!;
const name = process.env.HUA_CRM_RESTORE_SOURCE_DB!;
assert.match(name, /^hua_crm_test_[a-f0-9]{32}$/);
assert.match(token, /^[a-f0-9]{32}$/);
function preflight(env: Partial<NodeJS.ProcessEnv> = {}) {
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "await (await import('./tests/helpers/finance-preflight.mjs')).financePreflight()",
    ],
    { env: { ...process.env, ...env }, encoding: "utf8", timeout: 15000 },
  );
  assert.ifError(child.error);
  assert.equal(child.signal, null);
  return { exitCode: child.status, error: child.stderr };
}
try {
  const before = await databaseFingerprints(db);
  assert.equal(preflight().exitCode, 0);
  await db.query(`ALTER DATABASE "${name}" RESET hua.finance_owner`);
  try {
    const wrongOwner = preflight();
    assert.equal(
      wrongOwner.exitCode !== 0,
      true,
      "FIN10 wrong database accepted with matching environment",
    );
    assert.match(wrongOwner.error, /Finance ownership rejected/);
  } finally {
    await db.query(`ALTER DATABASE "${name}" SET hua.finance_owner TO '${token}'`);
  }
  const wrongRole = new URL(process.env.DATABASE_URL!);
  wrongRole.username = "postgres";
  for (const env of [
    { HUA_FINANCE_PURPOSE: undefined },
    { HUA_FINANCE_SOURCE: "fixture" },
    { HUA_FINANCE_STORAGE_RUN_ID: randomUUID().replaceAll("-", "") },
    { HUA_DELIVERY_STORAGE_RUN_ID: undefined },
    { DATABASE_URL: wrongRole.toString() },
    { CRM_CLUSTER_ROOT: process.cwd() },
  ])
    assert.notEqual(preflight(env).exitCode, 0);
  await db.query("CREATE TABLE fixture_delivery_clearance(id serial PRIMARY KEY)");
  assert.match(preflight().error, /Finance ownership rejected/);
  await db.query("DROP TABLE fixture_delivery_clearance");
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS FIN10 isolated purpose, role, directory, stored ownership and fixture exclusion before Payload",
  );

  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { sql } = await import("@payloadcms/db-postgres");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { outflowTables } = await import("../../src/migrations/20261223_210000_finance_outflows");
    const { upgrade, downgrade, restore } = await import("../helpers/finance-storage-fixture");
    const { confirmedOrigin } = await import("../helpers/delivery-storage-fixture");
    const { digestCommand, digestReceipt } = await import("../../src/lib/finance/digest");
    const { parseFinance } = await import("../../src/lib/finance/protocol");
    const { staffID } = await confirmedOrigin(p, db);
    await upgrade(db);
    const { verifyFixtureExclusion } = await import("../helpers/finance-storage-fixture");
    await verifyFixtureExclusion(p, db);
    const original = await databaseFingerprints(db);
    const key = randomUUID();
    const command = parseFinance({
      protocol: "finance-v1",
      action: "bind-person",
      operationKey: key,
      expectedActorID: staffID,
      targetStaffID: staffID,
      personID: randomUUID(),
      grantRevision: 0,
      rosterRef: randomUUID(),
    });
    const input = digestCommand(command);
    const fact = "b".repeat(64);
    const receipt = {
      action: "bind-person",
      operationKey: key,
      objectID: staffID,
      revision: 1,
      resultCode: "recorded",
    } as const;
    const signature = createHmac("sha256", p.secret)
      .update(digestReceipt(command, receipt, fact))
      .digest("hex");
    async function append({ query }: DeliveryContext, fault?: "missing" | "rebind" | "signature") {
      const event = (
        await query(sql`INSERT INTO finance_events
        (actor_kind,actor_id,staff_id,operation_key,action,input_digest,fact_digest)
        VALUES ('staff',${staffID},${staffID},${key},'bind-person',${input},${fact}) RETURNING id`)
      ).rows[0];
      if (fault === "missing") return;
      await query(sql`INSERT INTO finance_receipts
        (event_id,actor_kind,actor_id,operation_key,action,input_digest,fact_digest,object_id,revision,result_code,signature)
        VALUES (${event.id},'staff',${staffID},${key},'bind-person',${input},${fault === "rebind" ? input : fact},
          ${staffID},1,'recorded',${fault === "signature" ? "" : signature})`);
    }
    let entered = false;
    const reset = () => db.query(`ALTER DATABASE "${name}" RESET hua.finance_owner`);
    const recover = () => db.query(`ALTER DATABASE "${name}" SET hua.finance_owner TO '${token}'`);
    await reset();
    try {
      await assert.rejects(
        financeStorage(p, false, async () => {
          entered = true;
        }),
        /资金存储归属/,
      );
      assert.equal(entered, false);
    } finally {
      await recover();
    }
    try {
      await assert.rejects(
        financeStorage(p, false, async (ctx) => {
          await append(ctx);
          await reset();
        }),
        /资金存储归属/,
      );
    } finally {
      await recover();
    }
    const pgError = (code: string) => (err: unknown) => {
      for (let e = err; e instanceof Error; e = e.cause)
        if (Reflect.get(e, "code") === code) return true;
      return false;
    };
    for (const [fault, code] of [
      ["missing", "23514"],
      ["rebind", "23503"],
      ["signature", "23514"],
    ] as const)
      await assert.rejects(
        financeStorage(p, false, (ctx) => append(ctx, fault)),
        pgError(code),
      );
    for (const collection of ["finance-events", "finance-receipts"] as const) {
      await assert.rejects(p.find({ collection, overrideAccess: true }), /受信事务/);
      await assert.rejects(
        p.create({ collection, data: {} as never, overrideAccess: true }),
        /受信事务/,
      );
      const table = collection.replace("-", "_");
      await assert.rejects(db.query(`INSERT INTO ${table} DEFAULT VALUES`), pgError("42501"));
    }
    assert.deepEqual(await databaseFingerprints(db), original);
    await financeStorage(p, false, append);
    const sealed = await databaseFingerprints(db);
    for (const table of ["finance_events", "finance_receipts"]) {
      assert.equal(sealed.find((r) => r.table === table)?.count, "1");
      await assert.rejects(db.query(`DELETE FROM ${table}`), pgError("42501"));
      await assert.rejects(db.query(`UPDATE ${table} SET action='tamper'`), pgError("42501"));
    }
    await assert.rejects(
      db.query(
        "TRUNCATE finance_events,finance_receipts,finance_grant_audits,finance_term_approvals,finance_supplements,finance_term_bindings," +
          "finance_payments,finance_payment_reviews,finance_payment_roots,finance_payment_assignments,finance_allocation_batches,finance_allocations," +
          "finance_adjustments,finance_adjustment_audits,finance_adjustment_blocks,finance_amendments,finance_amendment_approvals," +
          "finance_transfer_pairs,finance_transfer_events,finance_payer_proofs,finance_reconciliations,finance_evidence_reads," +
          [...outflowTables, "finance_outflow_reads"].join(","),
      ),
      pgError("42501"),
    );
    await assert.rejects(financeStorage(p, false, append), pgError("23505"));
    await financeStorage(p, true, async ({ query }) => {
      const row = (
        await query(sql`SELECT signature FROM finance_receipts WHERE operation_key=${key}`)
      ).rows[0];
      assert.equal(row.signature, signature);
    });
    await db.query("BEGIN");
    try {
      await assert.rejects(downgrade(db), /Preserve finance history/);
    } finally {
      await db.query("ROLLBACK");
    }
    assert.deepEqual(await databaseFingerprints(db), sealed);
    console.log(
      "PASS FIN10 owner checks at both ends, atomic signed receipt binding, unique key, CMS/SQL append protection, nonempty down",
    );
    await restore(db);
    console.log(
      "PASS FIN10 populated upgrade, repeat migration and PG15 restore without write authority",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

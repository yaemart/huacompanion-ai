import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { customerHash } from "../../src/lib/customer";
import { verifyCustomer } from "../../src/server/customer/service";
import { databaseFingerprints } from "./database-fingerprints";

export async function nativeClosure(p: Payload) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const handle = randomBytes(32).toString("hex"),
    token = randomBytes(32).toString("hex");
  await p.create({
    collection: "customer-challenges",
    data: {
      email: `${randomUUID()}@example.invalid`,
      handle,
      tokenHash: customerHash(token),
      expiresAt: new Date(Date.now() + 600000).toISOString(),
      attempts: 0,
    },
  });
  const before = await databaseFingerprints(pool);
  const fence = await pool.connect();
  await pool.query(
    "CREATE FUNCTION d4c_pause_native() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(726299); RETURN NEW; END $$",
  );
  await pool.query(
    "CREATE TRIGGER d4c_pause AFTER INSERT ON customer_accounts FOR EACH ROW EXECUTE FUNCTION d4c_pause_native()",
  );
  let pending: ReturnType<typeof verifyCustomer> | undefined;
  try {
    await fence.query("BEGIN");
    await fence.query("SELECT pg_advisory_xact_lock(726299)");
    pending = verifyCustomer(p, { handle, token });
    const deadline = Date.now() + 10000;
    while (
      !(
        await pool.query(
          "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=726299 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
        )
      ).rowCount
    ) {
      assert.ok(
        Date.now() < deadline,
        "real new-account insert is waiting inside the creation transaction",
      );
      await new Promise((r) => setTimeout(r, 10));
    }
    await pool.query(`COMMENT ON DATABASE "${process.env.HUA_CRM_RESTORE_SOURCE_DB}" IS NULL`);
    await fence.query("COMMIT");
    await assert.rejects(pending, (e: unknown) => (e as { status: number }).status === 503);
    assert.deepEqual(
      await databaseFingerprints(pool),
      before,
      "closing the gate must not silently commit a legacy account",
    );
  } finally {
    await fence.query("ROLLBACK");
    fence.release();
    await pending?.catch(() => undefined);
    await pool.query(
      `COMMENT ON DATABASE "${process.env.HUA_CRM_RESTORE_SOURCE_DB}" IS 'hua-crm-restore:${process.env.HUA_CRM_RESTORE_RUN_ID}'`,
    );
    await pool.query("DROP TRIGGER d4c_pause ON customer_accounts");
    await pool.query("DROP FUNCTION d4c_pause_native()");
  }
  console.log(
    "PASS D4c closing the real run gate during new-account creation rolls back the whole transaction",
  );
}

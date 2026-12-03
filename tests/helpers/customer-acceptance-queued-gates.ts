import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { customerHash } from "../../src/lib/customer";
import { customerGrantAction } from "../../src/server/customer/access-command";
import { applyCustomerCutover } from "../../src/server/customer/access-cutover";
import {
  revokeImportedAccess,
  previewImportedRevoke,
} from "../../src/server/customer/access-imported";
import { verifyCustomer } from "../../src/server/customer/service";
import { businessCase, businessCustomer } from "./customer-business-fixture";
import { cutoverFixture } from "./customer-cutover-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function queuedGates(p: Payload) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const password = randomUUID();
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional queued gate administrator",
      email: `${randomUUID()}@example.invalid`,
      password,
      role: "admin",
      active: true,
    },
  });
  const login = await p.login({ collection: "staff", data: { email: admin.email, password } });
  const actor = { id: admin.id, headers: new Headers({ authorization: "JWT " + login.token }) };
  const account = await businessCustomer(p),
    c = await businessCase(p, admin);
  const grant = {
    action: "grant",
    customerID: account.account.id,
    operationKey: randomUUID(),
    expectedActorID: admin.id,
    target: { kind: "service-case", id: c.c.id },
    capability: "view",
    expected: { view: 0, confirm: 0 },
    origin: { kind: "independent" },
    evidence: "Fictional explicit business consent",
    reason: "Fictional queued product authorization",
  };
  const cutover = await cutoverFixture(p, admin, actor);
  const imported = await cutoverFixture(p, admin, actor);
  await applyCustomerCutover(p, actor, imported.command);
  const preview = await previewImportedRevoke(p, actor, imported.customer.id, imported.links[0].id);
  const importedCommand = {
    action: "revoke-imported-link" as const,
    customerID: imported.customer.id,
    legacyLinkID: imported.links[0].id,
    expectedDigest: preview.expectedDigest,
    operationKey: randomUUID(),
    expectedActorID: admin.id,
    reason: "Fictional queued imported source revocation",
  };
  const challenge = async (existing = false) => {
    const old = existing ? await businessCustomer(p, false) : undefined;
    const handle = randomBytes(32).toString("hex"),
      token = randomBytes(32).toString("hex");
    await p.create({
      collection: "customer-challenges",
      data: {
        email: old?.account.email ?? `${randomUUID()}@example.invalid`,
        handle,
        tokenHash: customerHash(token),
        expiresAt: new Date(Date.now() + 600000).toISOString(),
        attempts: 0,
      },
    });
    return { handle, token };
  };
  const fresh = await challenge(),
    oldRun = await challenge(true),
    oldSettings = await challenge(true);
  const cases: { name: string; lock: number; settings?: boolean; run(): Promise<unknown> }[] = [
    { name: "grant", lock: 726281, run: () => customerGrantAction(p, actor, grant) },
    { name: "cutover", lock: 726281, run: () => applyCustomerCutover(p, actor, cutover.command) },
    {
      name: "imported revoke",
      lock: 726281,
      run: () => revokeImportedAccess(p, actor, importedCommand),
    },
    { name: "native final authority lock", lock: 726272, run: () => verifyCustomer(p, fresh) },
    { name: "existing no-mail run closure", lock: 726281, run: () => verifyCustomer(p, oldRun) },
    {
      name: "existing no-mail settings closure",
      lock: 726281,
      settings: true,
      run: () => verifyCustomer(p, oldSettings),
    },
  ];
  const errors: unknown[] = [];
  for (const item of cases) {
    const before = await databaseFingerprints(pool);
    const fence = await pool.connect();
    let pending: Promise<unknown> | undefined;
    try {
      await fence.query("BEGIN");
      await fence.query("SELECT pg_advisory_xact_lock($1)", [item.lock]);
      pending = item.run();
      void pending.catch(() => undefined);
      const deadline = Date.now() + 10000;
      while (
        !(
          await pool.query(
            "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=$1 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
            [item.lock],
          )
        ).rowCount
      ) {
        assert.ok(Date.now() < deadline, "actual product waiter: " + item.name);
        await new Promise((r) => setTimeout(r, 10));
      }
      if (item.settings) await fence.query("UPDATE customer_settings SET enabled=false");
      else
        await pool.query(`COMMENT ON DATABASE "${process.env.HUA_CRM_RESTORE_SOURCE_DB}" IS NULL`);
      await fence.query("COMMIT");
      await assert.rejects(
        pending,
        (e: unknown) => (e as { status: number }).status === 503,
        item.name,
      );
      const comparable = (rows: typeof before) =>
        rows.filter((r) => !item.settings || r.table !== "customer_settings");
      assert.deepEqual(comparable(await databaseFingerprints(pool)), comparable(before));
      console.log("PASS D4c queued gate " + item.name + "503 and zero writes");
    } catch (e) {
      errors.push(e);
      console.log("FAIL D4c queued gate " + item.name + ": " + String(e));
    } finally {
      await fence.query("ROLLBACK");
      fence.release();
      await pending?.catch(() => undefined);
      await pool.query(
        `COMMENT ON DATABASE "${process.env.HUA_CRM_RESTORE_SOURCE_DB}" IS 'hua-crm-restore:${process.env.HUA_CRM_RESTORE_RUN_ID}'`,
      );
      await pool.query("UPDATE customer_settings SET enabled=true");
    }
  }
  if (errors.length) throw new AggregateError(errors, "Queued product release checks failed");
}

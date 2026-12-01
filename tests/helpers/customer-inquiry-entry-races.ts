import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { sql } from "@payloadcms/db-postgres";
import { transactionSession, executeSQL } from "../../src/server/db-types";
import { databaseFingerprints } from "./database-fingerprints";
import { readStaffInquiryContext } from "../../src/server/customer/access-staff";
export async function inquiryEntryRaces(
  p: Payload,
  admin: Staff,
  base: string,
  headers: Record<string, string>,
  inquiryID: number,
) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const findGlobal = p.findGlobal;
  let checked = false;
  p.findGlobal = (async (args) => {
    if (args.slug === "customer-settings") {
      const id = await args.req?.transactionID;
      assert.ok(id);
      const r = await executeSQL(
        p,
        id,
        sql`SELECT current_setting('transaction_read_only') AS ro, current_setting('transaction_isolation') AS iso`,
      );
      assert.deepEqual(r.rows[0], { ro: "on", iso: "read committed" });
      checked = true;
    }
    return findGlobal.call(p, args);
  }) as typeof p.findGlobal;
  try {
    const before = await databaseFingerprints(pool);
    await readStaffInquiryContext(p, { id: admin.id, headers: new Headers(headers) }, inquiryID);
    assert.equal(checked, true);
    assert.deepEqual(await databaseFingerprints(pool), before);
  } finally {
    p.findGlobal = findGlobal;
  }
  const password = randomUUID();
  const staff = await p.create({
    collection: "staff",
    req: { user: { ...admin, collection: "staff" } },
    data: {
      name: "Fictional context race",
      email: randomUUID() + "@example.invalid",
      password,
      role: "manager",
      active: true,
    },
  });
  const login = await p.login({ collection: "staff", data: { email: staff.email, password } });
  const actorHeaders = { authorization: "JWT " + login.token };
  for (const logout of [false, true]) {
    const id = await p.db.beginTransaction();
    assert.ok(id);
    await transactionSession(p, id).db.execute("SELECT pg_advisory_xact_lock(726281)");
    let committed = false;
    try {
      const response = fetch(
        base +
          `/api/customer/access?resource=inquiry-context&inquiryID=${inquiryID}&expectedActorID=${staff.id}`,
        { headers: actorHeaders },
      );
      const deadline = Date.now() + 10000;
      while (
        !(
          await pool.query(
            "SELECT 1 FROM pg_stat_activity WHERE wait_event='advisory' AND query LIKE '%726281%' LIMIT 1",
          )
        ).rowCount
      ) {
        assert.ok(Date.now() < deadline, "actual context lock wait");
        await new Promise((r) => setTimeout(r, 10));
      }
      if (logout)
        await p.update({
          collection: "staff",
          id: staff.id,
          data: { sessions: [] },
          req: { user: { ...admin, collection: "staff" }, transactionID: id },
        });
      await p.db.commitTransaction(id);
      committed = true;
      const before = await databaseFingerprints(pool);
      assert.equal((await response).status, logout ? 401 : 404);
      assert.deepEqual(await databaseFingerprints(pool), before);
    } finally {
      if (!committed) await p.db.rollbackTransaction(id);
    }
  }
  console.log(
    "PASS D3a2h READ ONLY/RC and real lock wait scope/logout refusal with unchanged database",
  );
}

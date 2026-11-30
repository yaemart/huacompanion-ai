import assert from "node:assert/strict";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { transactionSession } from "../../src/server/db-types";
import { customerRead, type CustomerIdentity } from "../../src/server/customer/service";
import { readAccessMessages } from "../../src/server/customer/access-projection";
import { databaseFingerprints } from "./database-fingerprints";
function projectionStatement(value: unknown): boolean {
  if (typeof value === "string") return value.includes("WITH authorized");
  if (Array.isArray(value)) return value.some(projectionStatement);
  if (!value || typeof value !== "object") return false;
  const node = value as { queryChunks?: unknown; value?: unknown };
  return projectionStatement(node.queryChunks) || projectionStatement(node.value);
}
export async function projectionProbes(
  p: Payload,
  customer: CustomerIdentity,
  inquiryID: number,
  conversationID: number,
  reference: string,
) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const noBusiness = new Proxy(p, {
    get(target, key) {
      if (key !== "find") return Reflect.get(target, key);
      return async (args: Parameters<Payload["find"]>[0]) => {
        assert.equal(
          args.collection,
          "customer-access-cutovers",
          "summary must not query any business list",
        );
        return p.find(args);
      };
    },
  });
  const summary = await customerRead(noBusiness, customer);
  assert.ok("track" in summary);
  assert.equal(summary.track, "v1");
  const originalBegin = p.db.beginTransaction.bind(p.db);
  for (const mode of ["relation", "failure"] as const) {
    let observed = false;
    const fp = await databaseFingerprints(pool);
    p.db.beginTransaction = async (...args) => {
      const id = await originalBegin(...args);
      assert.ok(id);
      const db = transactionSession(p, id).db;
      const execute = db.execute.bind(db);
      db.execute = (async (statement: Parameters<typeof execute>[0]) => {
        if (!observed && projectionStatement(statement)) {
          observed = true;
          const readonly = await execute("SHOW transaction_read_only");
          assert.equal(readonly.rows[0].transaction_read_only, "on");
          if (mode === "relation")
            await pool.query(
              "UPDATE support_conversations SET inquiry_links=$2::jsonb WHERE id=$1",
              [conversationID, JSON.stringify([{ reference }, { reference: "DELETED" }])],
            );
          else await execute("SELECT 1/0");
        }
        return execute(statement);
      }) as typeof db.execute;
      return id;
    };
    try {
      await assert.rejects(
        () => readAccessMessages(p, customer, inquiryID, { page: 1, limit: 25 }),
        { status: mode === "relation" ? 409 : 503 },
      );
      assert.equal(observed, true, "real projection statement reached the driver");
    } finally {
      p.db.beginTransaction = originalBegin;
      if (mode === "relation")
        await pool.query("UPDATE support_conversations SET inquiry_links=$2::jsonb WHERE id=$1", [
          conversationID,
          JSON.stringify([{ reference }]),
        ]);
    }
    assert.deepEqual(await databaseFingerprints(pool), fp);
  }
}

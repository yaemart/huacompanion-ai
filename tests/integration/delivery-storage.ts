import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import pg from "pg";
import { quoteCommandPreflight } from "../helpers/quote-command-preflight.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";

const token = process.env.HUA_DELIVERY_STORAGE_RUN_ID;
assert.match(token ?? "", /^[a-f0-9]{32}$/);
assert.equal(token, process.env.HUA_CRM_RESTORE_RUN_ID);
await quoteCommandPreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  for (const table of ["batches", "items", "bindings", "events", "receipts"]) {
    const name = "delivery_" + table;
    assert.equal(
      (await db.query("SELECT to_regclass($1)::text AS name", [name])).rows[0].name,
      name,
    );
  }
  assert.equal(
    (await db.query("SELECT delivery_storage_owner($1) AS owned", [token])).rows[0].owned,
    true,
  );
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { confirmedOrigin, downgradeDelivery, verifyDeliveryUpgrade, insertDeliveryFixture } =
      await import("../helpers/delivery-storage-fixture");
    const { withDeliveryTransaction, readDeliveryReceipt, DeliveryCommitUnknown } =
      await import("../../src/server/delivery/transaction");
    const origin = await confirmedOrigin(p, db);
    const other = await confirmedOrigin(p, db);
    await verifyDeliveryUpgrade(db);
    const key = {
      caseID: origin.caseID,
      actorID: origin.staffID,
      actorKind: "staff" as const,
      operationKey: randomUUID(),
      inputDigest: createHash("sha256").update("fictional delivery request").digest("hex"),
    };
    const before = await databaseFingerprints(db);
    // Both runtime markers still agree; only the independently measured database ownership is wrong.
    const name = (await db.query("SELECT current_database() AS name")).rows[0].name;
    assert.match(name, /^[a-z0-9_]+$/);
    let callbacks = 0;
    const probe = async () => {
      callbacks++;
      return { batchID: 1, eventID: 1 };
    };
    await db.query(`ALTER DATABASE "${name}" RESET hua.delivery_owner`);
    try {
      await assert.rejects(withDeliveryTransaction(p, key, probe), /交付存储/);
    } finally {
      await db.query(`ALTER DATABASE "${name}" SET hua.delivery_owner TO '${token}'`);
    }
    delete process.env.HUA_DELIVERY_STORAGE_RUN_ID;
    try {
      await assert.rejects(withDeliveryTransaction(p, key, probe), /交付存储/);
    } finally {
      process.env.HUA_DELIVERY_STORAGE_RUN_ID = token;
    }
    assert.equal(callbacks, 0);
    await assert.rejects(
      db.query("INSERT INTO delivery_batches DEFAULT VALUES"),
      /owned transaction/,
    );
    await assert.rejects(
      p.find({ collection: "delivery-items", overrideAccess: true }),
      /受信事务/,
    );
    await assert.rejects(
      p.create({ collection: "delivery-batches", data: {} as never, overrideAccess: true }),
      /受信事务/,
    );
    const pgError = (code: string, pattern?: RegExp) => (error: unknown) => {
      for (let e = error; e instanceof Error; e = e.cause) {
        if (Reflect.get(e, "code") === code && (!pattern || pattern.test(e.message))) return true;
      }
      return false;
    };
    for (const [fault, code, pattern] of [
      ["duplicate-line", "23505", /delivery_items/],
      ["cross-case", "23503", /delivery_bindings/],
      ["wrong-quantity", "23514", /frozen line/],
      ["missing-binding", "23514", /Incomplete delivery batch/],
    ] as const)
      await assert.rejects(
        withDeliveryTransaction(p, key, (req) =>
          insertDeliveryFixture(p, req, origin, key.actorID, fault, other.caseID),
        ),
        pgError(code, pattern),
      );
    assert.deepEqual(await databaseFingerprints(db), before);
    console.log(
      "PASS missing purpose, wrong physical owner, external writes, duplicate line, cross-case and incomplete batch all leave existing data intact",
    );

    const adapter = p.db as unknown as PostgresAdapter;
    const transaction = adapter.drizzle.transaction.bind(adapter.drizzle);
    let committed = false;
    adapter.drizzle.transaction = (async (fn, options) => {
      if (committed && options?.accessMode === "read only") throw Error("readback unavailable");
      const value = await transaction(fn as never, options);
      if (!committed && options?.accessMode === "read write") {
        committed = true;
        throw Error("real COMMIT acknowledgement lost");
      }
      return value;
    }) as typeof transaction;
    try {
      await assert.rejects(
        withDeliveryTransaction(p, key, (req) =>
          insertDeliveryFixture(p, req, origin, key.actorID),
        ),
        DeliveryCommitUnknown,
      );
    } finally {
      adapter.drizzle.transaction = transaction;
    }
    assert.equal(committed, true);
    const durable = await readDeliveryReceipt(p, key);
    assert.ok(durable);
    const sealed = await databaseFingerprints(db);
    assert.equal(
      sealed.find((r) => r.table === "delivery_items")?.count,
      String(origin.quote.lines.length),
    );
    assert.equal(
      sealed.find((r) => r.table === "delivery_bindings")?.count,
      String(origin.quote.lines.length),
    );
    assert.equal(sealed.find((r) => r.table === "delivery_receipts")?.count, "1");
    assert.equal(await readDeliveryReceipt(p, { ...key, actorKind: "customer" }), null);
    await assert.rejects(readDeliveryReceipt(p, { ...key, inputDigest: "0".repeat(64) }), /原键/);
    const secret = p.secret;
    p.secret = randomUUID();
    try {
      await assert.rejects(
        readDeliveryReceipt(p, { ...key, inputDigest: "0".repeat(64) }),
        (err: unknown) => err instanceof Error && Reflect.get(err, "status") === 503,
      );
    } finally {
      p.secret = secret;
    }
    const reused = { ...key, caseID: other.caseID };
    await assert.rejects(
      withDeliveryTransaction(p, reused, (req) =>
        insertDeliveryFixture(p, req, other, key.actorID),
      ),
      pgError("23505", /delivery_receipts_staff_id_operation_key/),
    );
    await assert.rejects(db.query("DELETE FROM delivery_receipts"), /owned transaction/);
    await assert.rejects(
      db.query("UPDATE delivery_receipts SET signature=repeat('0',64)"),
      /owned transaction/,
    );
    // PostgreSQL checks referencing tables before invoking BEFORE TRUNCATE triggers.
    await assert.rejects(db.query("TRUNCATE delivery_receipts"), pgError("0A000", /foreign key/));
    await assert.rejects(db.query("TRUNCATE delivery_itemize_keys"), /owned transaction/);
    await assert.rejects(
      db.query("TRUNCATE delivery_receipts, delivery_itemize_keys"),
      /owned transaction/,
    );
    await db.query("BEGIN");
    try {
      await assert.rejects(downgradeDelivery(db), /Preserve delivery history/);
    } finally {
      await db.query("ROLLBACK");
    }
    assert.deepEqual(await databaseFingerprints(db), sealed);
    const second = { ...reused, operationKey: randomUUID() };
    assert.deepEqual(
      await withDeliveryTransaction(p, second, (req) =>
        insertDeliveryFixture(p, req, other, key.actorID),
      ),
      await readDeliveryReceipt(p, second),
    );
    const old = before.filter((r) => !r.table.startsWith("delivery_"));
    assert.deepEqual(await databaseFingerprints(db, old), old);
    console.log(
      "PASS signed original key recovers actual lost COMMIT, unique actor/key, positive commit, immutable history and nonempty downgrade refusal",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

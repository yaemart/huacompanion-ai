import assert from "node:assert/strict";
import type { Payload } from "payload";
import type pg from "pg";
import type { ServiceQuoteV3Receipt } from "../../payload-types";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import * as migration from "../../src/migrations/20261212_040000_quote_v3_lifecycle_reasons";

export async function quoteLifecycleReasonMigration(db: pg.Client) {
  const before = await databaseFingerprints(db);
  const args = { db: { execute: (sql: string) => db.query(sql) } } as never;
  await migration.down(args);
  await migration.up(args);
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS B09 nullable private reason migration empty down/up preserves all existing rows and columns",
  );
}

export async function quoteLifecycleReason(p: Payload, db: pg.Client) {
  const failures: unknown[] = [];
  for (const operation of ["withdraw", "stage"] as const) {
    try {
      const x = await quoteLifecycleFixture(p, false);
      const body = {
        ...(operation === "withdraw" ? await x.withdraw() : await x.stage()),
        reason: "LIFECYCLE_PRIVATE_EXPLICIT_REASON",
      };
      const saved = await quoteV3Action(p, x.f.actor, body);
      const receipt = await p.db.findOne<ServiceQuoteV3Receipt>({
        collection: "service-quote-v3-receipts",
        where: { operationKey: { equals: body.operationKey } },
      });
      assert.ok(receipt);
      assert.equal(
        Reflect.get(receipt, "intentReason"),
        body.reason,
        "accepted lifecycle reason must be retained privately for audit",
      );
      assert.ok(
        receipt.record && typeof receipt.record === "object" && !Array.isArray(receipt.record),
      );
      assert.equal(
        Object.keys(receipt.record).length,
        8,
        "existing receipt record shape stays unchanged",
      );
      const event = (await db.query("SELECT * FROM service_events WHERE id=$1", [saved.eventID]))
        .rows[0];
      assert.equal(event.reason, null);
      assert.equal(JSON.stringify({ saved, event }).includes(body.reason), false);
      const update = (reason: unknown) =>
        db.query("UPDATE service_quote_v3_receipts SET intent_reason=$2 WHERE id=$1", [
          receipt.id,
          reason,
        ]);
      await assert.rejects(() => update("OTHER_PRIVATE_REASON"), { code: "23514" });
      await db.query(
        "ALTER TABLE service_quote_v3_receipts DISABLE TRIGGER quote_v3_evidence_history",
      );
      try {
        for (const reason of ["OTHER_PRIVATE_REASON", null]) {
          await update(reason);
          const before = await databaseFingerprints(db);
          await assert.rejects(() => quoteV3Action(p, x.f.actor, body), { status: 503 });
          assert.deepEqual(await databaseFingerprints(db), before);
        }
      } finally {
        await update(body.reason);
        await db.query(
          "ALTER TABLE service_quote_v3_receipts ENABLE TRIGGER quote_v3_evidence_history",
        );
      }
      assert.deepEqual(await quoteV3Action(p, x.f.actor, body), { ...saved, duplicate: true });
      console.log(
        "PASS B09 private " +
          operation +
          " reason persisted and signed outside old record; changed/removed reason refuses503, ordinary event stays safe",
      );
    } catch (error) {
      failures.push(error);
      console.error("FAIL B09 private reason", operation, error);
    }
  }
  if (failures.length) throw new AggregateError(failures, "Private lifecycle reason checks failed");
  const before = await databaseFingerprints(db);
  await assert.rejects(
    () => migration.down({ db: { execute: (sql: string) => db.query(sql) } } as never),
    { code: "23514" },
  );
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS B09 private reason nonempty rollback refuses without dropping history or columns",
  );
}

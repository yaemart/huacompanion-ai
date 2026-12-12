import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mock } from "node:test";
import type { Payload } from "payload";
import type pg from "pg";
import { sql } from "@payloadcms/db-postgres";
import { executeSQL } from "../../src/server/db-types";
import { quoteConfirmFixture, type ConfirmUnderTest } from "./quote-confirm-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { lifecycleOutcome } from "./quote-lifecycle-race-fixture";

export async function quoteConfirmEffects(p: Payload, db: pg.Client, confirm: ConfirmUnderTest) {
  for (const target of [
    "service-quotes",
    "service-cases",
    "service-events",
    "workflow-events",
    "workflow-tasks",
    "workflow-notifications",
    "workflow-customer-notifications",
    "workflow-mail-jobs",
    "service-quote-v3-receipts",
  ]) {
    await p.updateGlobal({
      slug: "workflow-settings",
      data: { enabledEvents: ["quote-sent", "quote-confirmed"], emailEnabled: true },
    });
    const f = await quoteConfirmFixture(p);
    const before = await databaseFingerprints(db);
    const update = p.db.updateOne.bind(p.db),
      create = p.db.create.bind(p.db);
    let hit = false;
    const ids = new Set<unknown>();
    p.db.updateOne = (async (args: Parameters<typeof update>[0]) => {
      ids.add(await args.req?.transactionID);
      const value = await update(args);
      if (args.collection === target) {
        hit = true;
        await executeSQL(p, (await args.req!.transactionID)!, sql`SELECT 1/0`);
      }
      return value;
    }) as typeof update;
    p.db.create = (async (args: Parameters<typeof create>[0]) => {
      ids.add(await args.req?.transactionID);
      const value = await create(args);
      if (args.collection === target) {
        hit = true;
        await executeSQL(p, (await args.req!.transactionID)!, sql`SELECT 1/0`);
      }
      return value;
    }) as typeof create;
    try {
      await assert.rejects(
        () => confirm(p, f.principal, f.body),
        (error: unknown) => {
          assert.equal((error as { status: number }).status, 503);
          assert.doesNotMatch(String(error), /PRIVATE|cost|成本/);
          return true;
        },
      );
      assert.equal(hit, true, "actual write must be reached: " + target);
      assert.equal(ids.size, 1);
      assert.equal(ids.has(undefined), false);
    } finally {
      p.db.updateOne = update;
      p.db.create = create;
    }
    assert.deepEqual(await databaseFingerprints(db), before, target);
    const result = await confirm(p, f.principal, f.body);
    const after = await databaseFingerprints(db);
    assert.deepEqual(await confirm(p, f.principal, f.body), { ...result, duplicate: true });
    assert.deepEqual(await databaseFingerprints(db), after);
    console.log(
      "PASS B11 actual " +
        target +
        " post-write failure rolls back all tables; same original key retries once",
    );
  }
  for (const sameKey of [true, false]) {
    const f = await quoteConfirmFixture(p);
    const results = await Promise.all([
      lifecycleOutcome(confirm(p, f.principal, f.body)),
      lifecycleOutcome(
        confirm(p, f.principal, sameKey ? f.body : { ...f.body, key: randomUUID() }),
      ),
    ]);
    const values = results.filter((r) => "value" in r);
    assert.equal(values.length, sameKey ? 2 : 1);
    if (sameKey) {
      assert.equal(values.filter((r) => r.value.duplicate === true).length, 1);
    } else {
      const rejected = results.find((r) => "error" in r);
      assert.ok(rejected && "error" in rejected);
      assert.equal((rejected.error as { status: number }).status, 409);
    }
    const events = (
      await db.query(
        "SELECT id FROM service_events WHERE action='confirm' AND service_case_id=$1",
        [f.x.saved.case],
      )
    ).rows;
    assert.equal(events.length, 1);
    assert.equal(
      (
        await db.query(
          "SELECT id FROM service_quote_v3_receipts WHERE quote_id=$1 AND record->>'action'='confirm'",
          [f.body.quote],
        )
      ).rows.length,
      1,
    );
    assert.equal(
      (await db.query("SELECT id FROM workflow_events WHERE key=$1", [`business:${events[0].id}`]))
        .rows.length,
      1,
    );
    console.log(
      "PASS B11 concurrent " +
        (sameKey ? "same original key returns one duplicate" : "different keys reject one409") +
        "; exactly one confirmation/event/receipt/workflow",
    );
  }
  const f = await quoteConfirmFixture(
    p,
    false,
    false,
    false,
    new Date(Date.now() + 60000).toISOString(),
  );
  const before = await databaseFingerprints(db);
  const find = p.db.findOne.bind(p.db);
  let reached = false;
  p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
    const value = await find(args);
    if (!reached && args.collection === "provider-capabilities") {
      reached = true;
      mock.timers.enable({ apis: ["Date"], now: Date.parse(f.x.quote.expiresAt) });
    }
    return value;
  }) as typeof find;
  try {
    await assert.rejects(() => confirm(p, f.principal, f.body), { status: 409 });
    assert.equal(reached, true);
  } finally {
    p.db.findOne = find;
    mock.timers.reset();
  }
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS B11 expires during actual reference verification: final pre-write expiry check409, all-table zero writes",
  );
}

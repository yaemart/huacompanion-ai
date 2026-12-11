import assert from "node:assert/strict";
import { mock } from "node:test";
import pg from "pg";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { executeSQL } from "../../src/server/db-types";
import * as migration from "../../src/migrations/20261212_040000_quote_v3_lifecycle_reasons";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { lifecycleOutcome } from "./quote-lifecycle-race-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { businessCustomer, businessGrant } from "./customer-business-fixture";

async function concurrentReasonRollback(p: Payload, db: pg.Client) {
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int n FROM service_quote_v3_receipts WHERE intent_reason IS NOT NULL",
      )
    ).rows[0].n,
    0,
    "the writer must insert the first nonnull reason",
  );
  const x = await quoteLifecycleFixture(p, false);
  const body = await x.withdraw();
  const rollback = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await rollback.connect();
  const rollbackPID = (await rollback.query("SELECT pg_backend_pid() pid")).rows[0].pid;
  await rollback.query("BEGIN");
  await rollback.query("SET LOCAL statement_timeout='15s'");
  let release!: () => void;
  let entered!: () => void;
  const ready = new Promise<void>((resolve) => (entered = resolve));
  const resume = new Promise<void>((resolve) => (release = resolve));
  const create = p.db.create.bind(p.db);
  let writerPID = 0;
  p.db.create = (async (args: Parameters<typeof create>[0]) => {
    const value = await create(args);
    if (args.collection === "service-quote-v3-receipts") {
      writerPID = (
        await executeSQL(p, (await args.req!.transactionID)!, sql`SELECT pg_backend_pid() pid`)
      ).rows[0].pid as number;
      entered();
      await resume;
    }
    return value;
  }) as typeof create;
  const writer = lifecycleOutcome(quoteV3Action(p, x.f.actor, body));
  let down: ReturnType<typeof lifecycleOutcome<void>> | undefined;
  const timer = setTimeout(entered, 10000);
  let observed = false;
  try {
    await Promise.race([
      ready,
      writer.then((result) => {
        if ("error" in result) throw result.error;
        assert.fail("writer must pause after actual reason insert before COMMIT");
      }),
    ]);
    assert.ok(writerPID);
    down = lifecycleOutcome(
      migration.down({ db: { execute: (query: string) => rollback.query(query) } } as never),
    );
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      const wait = await db.query(
        `SELECT 1 FROM pg_locks WHERE pid=$1 AND locktype='relation'
        AND relation='service_quote_v3_receipts'::regclass AND mode='AccessExclusiveLock'
        AND NOT granted AND $2=ANY(pg_blocking_pids(pid))`,
        [rollbackPID, writerPID],
      );
      if (wait.rowCount) {
        observed = true;
        break;
      }
    }
  } finally {
    clearTimeout(timer);
    release();
    if (down) await down;
    await rollback.query("ROLLBACK");
    await writer;
    p.db.create = create;
    await rollback.end();
  }
  assert.equal(observed, true, "actual rollback DDL must wait for the first reason writer");
  assert.ok(down);
  const outcome = await down;
  assert.ok("error" in outcome, "rollback must refuse after the pending first reason commits");
  assert.equal((outcome.error as { code?: string }).code, "23514");
  const result = await writer;
  if ("error" in result) throw result.error;
  const receipt = await db.query(
    "SELECT intent_reason FROM service_quote_v3_receipts WHERE operation_key=$1",
    [body.operationKey],
  );
  assert.equal(receipt.rows[0].intent_reason, body.reason);
  assert.deepEqual(await quoteV3Action(p, x.f.actor, body), { ...result.value, duplicate: true });
  console.log(
    "PASS B09 review concurrent rollback waits for first reason COMMIT then refuses23514; column, reason and signed replay preserved",
  );
}

async function draftWithdrawalNotification(p: Payload, db: pg.Client) {
  const x = await quoteLifecycleFixture(p, false);
  const customer = await businessCustomer(p);
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  await businessGrant(p, x.f.admin, customer.account.id, "service-case", x.saved.case, "view");
  await p.updateGlobal({
    slug: "workflow-settings",
    data: { enabledEvents: ["quote-sent", "case-stage"], emailEnabled: true },
  });
  const workflow = async () =>
    (await databaseFingerprints(db)).filter((r) => r.table.startsWith("workflow_"));
  const before = await workflow();
  const body = await x.withdraw();
  const saved = await quoteV3Action(p, x.f.actor, body);
  assert.equal((await x.row())!.status, "withdrawn");
  assert.deepEqual(
    await workflow(),
    before,
    "unpublished draft withdrawal cannot notify customer or queue mail",
  );
  const receipt = await db.query(
    "SELECT intent_reason FROM service_quote_v3_receipts WHERE operation_key=$1",
    [body.operationKey],
  );
  assert.equal(receipt.rows[0].intent_reason, body.reason);
  const after = await databaseFingerprints(db);
  assert.deepEqual(await quoteV3Action(p, x.f.actor, body), { ...saved, duplicate: true });
  assert.deepEqual(await databaseFingerprints(db), after);

  const sent = await quoteLifecycleFixture(p, false);
  await businessGrant(
    p,
    sent.f.admin,
    customer.account.id,
    "service-case",
    sent.saved.case,
    "view",
  );
  await quoteV3Action(p, sent.f.actor, await sent.send());
  const notices = await db.query(
    "SELECT id FROM workflow_customer_notifications WHERE service_case_id=$1",
    [sent.saved.case],
  );
  assert.equal(notices.rowCount, 1);
  const withdrawal = await sent.withdraw();
  const result = await quoteV3Action(p, sent.f.actor, withdrawal);
  const current = await db.query(
    "SELECT id FROM workflow_customer_notifications WHERE service_case_id=$1",
    [sent.saved.case],
  );
  assert.equal(current.rowCount, 2, "withdrawing the public latest quote still notifies");
  const stable = await databaseFingerprints(db);
  assert.deepEqual(await quoteV3Action(p, sent.f.actor, withdrawal), {
    ...result,
    duplicate: true,
  });
  assert.deepEqual(await databaseFingerprints(db), stable);
  console.log(
    "PASS B09 review private draft withdrawal keeps signed audit without workflow; public sent withdrawal still notifies; both original keys zero extra rows",
  );
}

async function expiryBeforeWrite(p: Payload, db: pg.Client) {
  const x = await quoteLifecycleFixture(p, false, new Date(Date.now() + 120000).toISOString());
  const body = await x.send();
  const before = await databaseFingerprints(db);
  const find = p.find.bind(p);
  let hit = false;
  p.find = (async (args: Parameters<typeof find>[0]) => {
    const result = await find(args);
    if (
      args.collection === "service-quotes" &&
      JSON.stringify(args.where).includes('"sent","accepted"')
    ) {
      hit = true;
      mock.timers.enable({ apis: ["Date"], now: Date.parse(x.quote.expiresAt) });
    }
    return result;
  }) as typeof find;
  try {
    await assert.rejects(() => quoteV3Action(p, x.f.actor, body), { status: 409 });
  } finally {
    p.find = find;
    mock.timers.reset();
  }
  assert.equal(
    hit,
    true,
    "expiry must cross after qualification and old quote lookup, before first write",
  );
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS B09 review actual send time reaches expiry after eligibility:409, old/new quotes, case, queues and receipt all unchanged",
  );
}

export async function quoteLifecycleReviewChecks(p: Payload, db: pg.Client) {
  const failures: unknown[] = [];
  for (const check of [concurrentReasonRollback, draftWithdrawalNotification, expiryBeforeWrite]) {
    try {
      await check(p, db);
    } catch (error) {
      failures.push(error);
      console.error("FAIL B09 review", check.name, error);
    }
  }
  if (failures.length) throw new AggregateError(failures, "Lifecycle review checks failed");
}

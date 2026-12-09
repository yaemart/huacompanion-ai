import assert from "node:assert/strict";
import type pg from "pg";
import { sql, type PostgresAdapter } from "@payloadcms/db-postgres";
import { quoteV3Transaction, quoteV3Session } from "../../src/server/business/quote-v3-transaction";
import { quoteSnapshotReleased } from "../../src/server/business/quote-v3-release";
import { executeSQL } from "../../src/server/db-types";
import { businessTransaction } from "../../src/server/business/service";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { customerTransaction } from "../../src/server/customer/service";
import { catalogVersionOptions } from "../../src/server/catalog/pricing-options";
import { catalogVersionCommand } from "../../src/server/catalog/pricing";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { databaseFingerprints } from "./database-fingerprints";
import type { quotePrivateFixture } from "./quote-private-fixture";

export async function quoteCoreLocks(
  f: Awaited<ReturnType<typeof quotePrivateFixture>>,
  db: pg.Client,
) {
  const p = f.p,
    pool = (p.db as unknown as PostgresAdapter).pool;
  assert.equal(await quoteSnapshotReleased(p), true);
  const before = await databaseFingerprints(db);
  for (const [key, value] of [
    ["APP_ENV", "trial"],
    ["HUA_QUOTE_SNAPSHOT_ACCEPTANCE", "false"],
    ["HUA_QUOTE_SNAPSHOT_RUN_ID", "0".repeat(32)],
    ["CRM_CLUSTER_ROOT", "/wrong-cluster"],
    ["HUA_CRM_RESTORE_SOURCE_DB", "hua_crm_test_" + "0".repeat(32)],
  ]) {
    const old = process.env[key];
    try {
      process.env[key] = value;
      assert.equal(await quoteSnapshotReleased(p), false);
      await assert.rejects(
        () => quoteV3Transaction(p, async () => assert.fail("closed gate callback")),
        { status: 503 },
      );
    } finally {
      process.env[key] = old;
    }
  }
  const connection = pool.options.connectionString;
  try {
    pool.options.connectionString = connection + "?wrong-pool=1";
    assert.equal(await quoteSnapshotReleased(p), false);
  } finally {
    pool.options.connectionString = connection;
  }
  const name = new URL(process.env.DATABASE_URL!).pathname.slice(1);
  assert.match(name, /^hua_crm_test_[a-f0-9]{32}$/);
  await db.query(`COMMENT ON DATABASE "${name}" IS 'wrong-actual-owner'`);
  try {
    assert.equal(
      await quoteSnapshotReleased(p),
      false,
      "matching env must not override actual DB identity",
    );
    await assert.rejects(() => quoteV3Transaction(p, async () => assert.fail("wrong actual DB")), {
      status: 503,
    });
  } finally {
    await db.query(
      `COMMENT ON DATABASE "${name}" IS 'hua-crm-restore:${process.env.HUA_CRM_RESTORE_RUN_ID}'`,
    );
  }
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS quote purpose/run/pool/directory and actual DB owner mismatch close with zero table writes",
  );

  for (const readOnly of [false, true])
    for (const [blocked, previous] of [
      [726271, []],
      [726281, [726271]],
      [726283, [726271, 726281]],
      [726272, [726271, 726281, 726283]],
    ] as const) {
      await db.query("BEGIN");
      await db.query("SELECT pg_advisory_xact_lock($1)", [blocked]);
      let settled = false;
      const pending = quoteV3Transaction(
        p,
        async (req) => {
          await quoteV3Session(p, req);
          const locks = (
            await executeSQL(
              p,
              (await req.transactionID)!,
              sql`
          SELECT objid::int id,mode FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid()
          AND granted AND classid=0 AND objsubid=1 ORDER BY objid`,
            )
          ).rows;
          assert.deepEqual(
            locks.map((r) => r.id),
            [726271, 726272, 726281, 726283],
          );
          assert.ok(locks.every((r) => r.mode === (readOnly ? "ShareLock" : "ExclusiveLock")));
        },
        { readOnly },
      )
        .then(
          () => ({}),
          (error: unknown) => ({ error }),
        )
        .finally(() => {
          settled = true;
        });
      try {
        let waiter: number | undefined;
        const deadline = Date.now() + 6000;
        while (!waiter && !settled && Date.now() < deadline)
          waiter = (
            await pool.query(
              `SELECT pid FROM pg_locks WHERE locktype='advisory'
            AND objid=$1 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`,
              [blocked],
            )
          ).rows[0]?.pid;
        assert.ok(waiter, "expected actual wait on " + blocked);
        const granted = (
          await pool.query(
            `SELECT objid::int id FROM pg_locks WHERE pid=$1
          AND locktype='advisory' AND granted AND classid=0 AND objsubid=1 ORDER BY objid`,
            [waiter],
          )
        ).rows;
        assert.deepEqual(
          granted.map((r) => r.id),
          previous,
          "only earlier locks may be held",
        );
        await db.query("COMMIT");
        const outcome = await pending;
        if ("error" in outcome) throw outcome.error;
      } finally {
        await db.query("ROLLBACK");
        await pending;
      }
    }
  await f.transaction(
    (req) => assert.rejects(() => quoteV3Session(p, req), { status: 503 }),
    false,
  );
  await quoteV3Transaction(p, async (req) => {
    await assert.rejects(() => quoteV3Session(p, { ...req }), { status: 503 });
  });
  await quoteV3Transaction(
    p,
    async (req) => {
      await assert.rejects(() => quoteV3Session(p, req, true), { status: 503 });
    },
    { readOnly: true },
  );
  await assert.rejects(
    () =>
      quoteV3Transaction(
        p,
        async (req) => {
          await executeSQL(
            p,
            (await req.transactionID)!,
            sql`UPDATE teams SET name='invalid read-only write' WHERE id=${f.team.id}`,
          );
        },
        { readOnly: true },
      ),
    (e: unknown) => sqlCode(e) === "25006",
  );

  const adapter = p.db as unknown as PostgresAdapter;
  const original = adapter.drizzle.transaction.bind(adapter.drizzle);
  adapter.drizzle.transaction = (async (fn, options) =>
    original(async (tx) => {
      await tx.execute("SET LOCAL lock_timeout='1200ms'");
      return fn(tx as never);
    }, options)) as typeof original;
  try {
    for (const outer of [
      (fn: () => Promise<void>) => businessTransaction(p, fn),
      (fn: () => Promise<void>) => accessTransaction(p, "write", fn),
      (fn: () => Promise<void>) => customerTransaction(p, fn),
      (fn: () => Promise<void>) => quoteV3Transaction(p, fn),
    ])
      await outer(async () => {
        await assert.rejects(
          () => quoteV3Transaction(p, async () => assert.fail("nested new transaction")),
          { status: 503 },
        );
      });
    await quoteV3Transaction(p, async () => {
      for (const inner of [
        () => businessTransaction(p, async () => undefined),
        () => accessTransaction(p, "read", async () => undefined),
        () => customerTransaction(p, async () => undefined),
        () => catalogVersionOptions(p, { ...f.admin, collection: "staff" }, {}),
        () => catalogVersionCommand(p, { ...f.admin, collection: "staff" }, {}),
        () => providerCapabilityCommand(p, { ...f.admin, collection: "staff" }, {}),
      ])
        await assert.rejects(inner, { status: 503 });
    });
  } finally {
    adapter.drizzle.transaction = original;
  }
  for (const outer of [
    (fn: () => Promise<void>) => businessTransaction(p, fn),
    (fn: () => Promise<void>) => accessTransaction(p, "write", fn),
    (fn: () => Promise<void>) => customerTransaction(p, fn),
    (fn: () => Promise<void>) => quoteV3Transaction(p, fn),
  ]) {
    let resume!: () => void;
    const released = new Promise<void>((r) => {
      resume = r;
    });
    let child!: Promise<{ value: string } | { error: unknown }>;
    await outer(async () => {
      child = (async () => {
        await released;
        return quoteV3Transaction(p, async () => "after-parent-commit");
      })().then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
    });
    resume();
    const outcome = await child;
    assert.deepEqual(
      outcome,
      { value: "after-parent-commit" },
      "completed parent context must not block a later independent transaction",
    );
  }
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS real exclusive/shared 271→281→283→272 order, original req proof, read-only and old/new nested boundaries",
  );
}
function sqlCode(error: unknown) {
  const e = error as { code?: string; cause?: { code?: string } };
  return e.cause?.code ?? e.code;
}

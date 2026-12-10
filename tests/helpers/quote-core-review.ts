import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PayloadRequest } from "payload";
import type pg from "pg";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import { quoteSnapshotReleased } from "../../src/server/business/quote-v3-release";
import {
  authenticateQuoteV3Customer,
  currentQuoteV3Customer,
} from "../../src/server/customer/quote-v3-auth";
import { businessTransaction } from "../../src/server/business/service";
import { customerTransaction } from "../../src/server/customer/service";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { contentTransaction } from "../../src/server/content/service";
import { catalogVersionRead } from "../../src/server/catalog/pricing-read";
import { reviewProvider } from "../../src/server/provider-review";
import { businessCustomer } from "./customer-business-fixture";
import { customerHash } from "../../src/lib/customer";
import { databaseFingerprints } from "./database-fingerprints";
import type { quotePrivateFixture } from "./quote-private-fixture";
import type { quoteCoreAuth } from "./quote-core-auth";

export async function quoteCoreReview(
  f: Awaited<ReturnType<typeof quotePrivateFixture>>,
  db: pg.Client,
  native: Awaited<ReturnType<typeof quoteCoreAuth>>,
) {
  const p = f.p,
    adapter = p.db as unknown as PostgresAdapter,
    pool = adapter.pool;
  const failures: unknown[] = [];
  async function check(name: string, run: () => Promise<void>) {
    try {
      await run();
      console.log("PASS B05a review", name);
    } catch (error) {
      failures.push(error);
      console.log("FAIL B05a review", name, (error as Error).message.slice(0, 120));
    }
  }
  for (const readOnly of [false, true])
    await check(
      "Payload error cannot escape original " + (readOnly ? "read-only" : "write") + " req",
      async () => {
        const marker = "ESCAPED original request " + randomUUID();
        let failed = false;
        await assert.rejects(() =>
          quoteV3Transaction(
            p,
            async (req) => {
              try {
                await p.create({
                  collection: "teams",
                  req,
                  data: { name: readOnly ? "read-only violation" : "" },
                });
              } catch {
                failed = true;
              }
              try {
                await p.create({ collection: "teams", req, data: { name: marker } });
              } catch {}
            },
            { readOnly },
          ),
        );
        assert.equal(failed, true, "the first real Payload operation must fail");
        assert.equal(
          (await db.query("SELECT count(*)::int n FROM teams WHERE name=$1", [marker])).rows[0].n,
          0,
          "caught operation failure must not permit autonomous committed rows",
        );
      },
    );
  await check("completed original req cannot fall back to default Drizzle", async () => {
    let captured!: PayloadRequest;
    await quoteV3Transaction(p, async (req) => {
      captured = req;
    });
    const before = await databaseFingerprints(db);
    await assert.rejects(() =>
      p.create({ collection: "teams", req: captured, data: { name: "ESCAPED stale request" } }),
    );
    assert.deepEqual(await databaseFingerprints(db), before);
  });
  const query = pool.query.bind(pool);
  for (const change of ["run", "isolated", "schema", "url", "source"] as const)
    await check("gate pins in-flight env snapshot " + change, async () => {
      const original = { ...process.env };
      let observed = false;
      pool.query = (async (...args: unknown[]) => {
        const result = await Reflect.apply(query, pool, args);
        const statement = args[0];
        if (typeof statement === "string" && statement.includes("shobj_description") && !observed) {
          observed = true;
          if (change === "run") {
            process.env.HUA_CRM_RESTORE_RUN_ID = "f".repeat(32);
            process.env.HUA_QUOTE_SNAPSHOT_RUN_ID = "f".repeat(32);
          }
          if (change === "isolated") process.env.HUA_CRM_ISOLATED = "false";
          if (change === "schema") process.env.HUA_DEMO_SCHEMA_PUSH = "true";
          if (change === "url") process.env.APP_URL = "http://127.0.0.1:3300";
          if (change === "source")
            process.env.HUA_CRM_RESTORE_SOURCE_DB = "hua_crm_test_" + "f".repeat(32);
        }
        return result;
      }) as unknown as typeof pool.query;
      try {
        assert.equal(await quoteSnapshotReleased(p), false);
        assert.equal(observed, true);
      } finally {
        pool.query = query as typeof pool.query;
        for (const key of [
          "HUA_CRM_RESTORE_RUN_ID",
          "HUA_QUOTE_SNAPSHOT_RUN_ID",
          "HUA_CRM_ISOLATED",
          "HUA_DEMO_SCHEMA_PUSH",
          "APP_URL",
          "HUA_CRM_RESTORE_SOURCE_DB",
        ])
          if (original[key] === undefined) delete process.env[key];
          else process.env[key] = original[key];
      }
    });
  await check("Cookie captured before first await", async () => {
    const a = await businessCustomer(p),
      b = await businessCustomer(p);
    const headers = new Headers({ cookie: `hua-customer=${a.token}` });
    let resume!: () => void, reached!: () => void;
    const barrier = new Promise<void>((r) => {
      resume = r;
    });
    const entered = new Promise<void>((r) => {
      reached = r;
    });
    let paused = false;
    pool.query = (async (...args: unknown[]) => {
      const result = await Reflect.apply(query, pool, args);
      const statement = args[0];
      if (typeof statement === "string" && statement.includes("shobj_description") && !paused) {
        paused = true;
        reached();
        await barrier;
      }
      return result;
    }) as unknown as typeof pool.query;
    const pending = authenticateQuoteV3Customer(p, headers).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    try {
      await Promise.race([
        entered,
        pending.then(() => assert.fail("factory settled before gate barrier")),
      ]);
      headers.set("cookie", `hua-customer=${b.token}`);
    } finally {
      resume();
    }
    const outcome = await pending;
    pool.query = query as typeof pool.query;
    if ("error" in outcome) throw outcome.error;
    const current = await quoteV3Transaction(p, (req) =>
      currentQuoteV3Customer(p, outcome.value, req),
    );
    assert.equal(current.id, a.account.id, "original A Cookie must never become B");
  });
  await check("tokenHash-only change invalidates unchanged session IDs", async () => {
    const c = await businessCustomer(p);
    const principal = await authenticateQuoteV3Customer(
      p,
      new Headers({ cookie: `hua-customer=${c.token}` }),
    );
    await p.update({
      collection: "customer-sessions",
      id: c.session.id,
      data: { tokenHash: customerHash(randomUUID().replaceAll("-", "").repeat(2)) },
    });
    const before = await databaseFingerprints(db);
    await assert.rejects(
      () => quoteV3Transaction(p, (req) => currentQuoteV3Customer(p, principal, req)),
      { status: 401 },
    );
    assert.deepEqual(await databaseFingerprints(db), before);
  });
  const transaction = adapter.drizzle.transaction.bind(adapter.drizzle);
  adapter.drizzle.transaction = (async (fn, options) =>
    transaction(async (tx) => {
      await tx.execute("SET LOCAL lock_timeout='1200ms'");
      return fn(tx as never);
    }, options)) as typeof transaction;
  try {
    for (const readOnly of [false, true])
      for (const [name, call] of [
        [
          "catalog-read",
          () =>
            catalogVersionRead(p, native.actor, {
              expectedActorID: native.staff.id,
              teamID: f.team.id,
              kind: "price",
              page: 1,
              limit: 10,
            }),
        ],
        [
          "provider-review",
          () =>
            reviewProvider(p, native.staff, {
              id: 1,
              status: "paused",
              reason: "Fictional nested review",
              updatedAt: new Date().toISOString(),
              key: randomUUID(),
            }),
        ],
        ["content", () => contentTransaction(p, async () => undefined)],
      ] as const)
        await check(
          "nested " + name + " refused before leasing, readonly=" + readOnly,
          async () => {
            await quoteV3Transaction(
              p,
              async () => {
                let leases = 0;
                const acquire = () => {
                  leases++;
                };
                pool.on("acquire", acquire);
                try {
                  await assert.rejects(call, { status: 503 });
                  assert.equal(leases, 0, "no child pool lease is allowed");
                } finally {
                  pool.off("acquire", acquire);
                }
              },
              { readOnly },
            );
          },
        );
    await check("content parent refuses quote child before lease", async () => {
      await contentTransaction(p, async () => {
        let leases = 0;
        const acquire = () => {
          leases++;
        };
        pool.on("acquire", acquire);
        try {
          await assert.rejects(() => quoteV3Transaction(p, async () => undefined), { status: 503 });
          assert.equal(leases, 0);
        } finally {
          pool.off("acquire", acquire);
        }
      });
    });
    for (const [name, outer] of [
      ["business", (fn: () => Promise<void>) => businessTransaction(p, fn)],
      ["customer", (fn: () => Promise<void>) => customerTransaction(p, fn)],
      ["access", (fn: () => Promise<void>) => accessTransaction(p, "write", fn)],
    ] as const)
      await check("owner stays active through " + name + " rollback", async () => {
        const rollback = p.db.rollbackTransaction.bind(p.db);
        let release!: () => void, reached!: () => void, start!: () => void, after!: () => void;
        const barrier = new Promise<void>((r) => {
          release = r;
        });
        const entered = new Promise<void>((r) => {
          reached = r;
        });
        const signal = new Promise<void>((r) => {
          start = r;
        });
        const finalSignal = new Promise<void>((r) => {
          after = r;
        });
        let child!: Promise<{ value?: string; error?: unknown }>, late!: Promise<string>;
        p.db.rollbackTransaction = (async (id) => {
          reached();
          await barrier;
          return rollback(id);
        }) as typeof rollback;
        const parent = outer(async () => {
          child = (async () => {
            await signal;
            return quoteV3Transaction(p, async () => "invalid-during-rollback");
          })().then(
            (value) => ({ value }),
            (error: unknown) => ({ error }),
          );
          late = (async () => {
            await finalSignal;
            return quoteV3Transaction(p, async () => "after-rollback");
          })();
          throw new Error("fixture parent rollback");
        }).then(
          () => assert.fail("parent must fail"),
          (error: unknown) => error,
        );
        try {
          await entered;
          start();
          const outcome = await child;
          assert.equal(
            (outcome.error as { status?: number })?.status,
            503,
            "rollback still owns locks",
          );
        } finally {
          release();
          await parent;
          p.db.rollbackTransaction = rollback;
          after();
          await late;
        }
      });
  } finally {
    adapter.drizzle.transaction = transaction;
    pool.query = query as typeof pool.query;
  }
  if (failures.length) throw new AggregateError(failures, "B05a review regressions");
}

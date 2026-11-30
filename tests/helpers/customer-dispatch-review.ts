import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { businessCustomer, businessCase, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { transactionSession } from "../../src/server/db-types";
import {
  dispatchCustomerAccessMail,
  recheckCustomerMail,
} from "../../src/server/customer/access-dispatch";
export async function dispatchReview(p: Payload, admin: Staff) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const make = async () => {
    await pool.query(
      "UPDATE local_mail_dispatch SET next_at=clock_timestamp()-interval '1 millisecond' WHERE owner IS NULL",
    );
    const customer = await businessCustomer(p),
      f = await businessCase(p, admin),
      grant = await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
    const n = await p.create({
      collection: "workflow-customer-notifications",
      data: {
        key: randomUUID(),
        customer: customer.account.id,
        inquiry: f.inquiry.id,
        serviceCase: f.c.id,
        type: "case-stage",
        title: "Business update",
      },
    });
    const job = await p.create({
      collection: "workflow-mail-jobs",
      data: {
        key: randomUUID(),
        customerNotification: n.id,
        status: "queued",
        attempts: 0,
        nextAt: new Date(0).toISOString(),
      },
    });
    return { customer, f, grant, n, job };
  };
  const revoke = (f: Awaited<ReturnType<typeof make>>) =>
    accessTransaction(p, "write", (req) =>
      p.update({
        collection: "customer-grant-sources",
        id: f.grant.source.id,
        req,
        context: { customerAccessWriteToken },
        data: {
          revokedAt: new Date().toISOString(),
          revokedBy: admin.id,
          revocationReason: "Fictional review revocation",
        },
      }),
    );
  const read = (id: number) => p.findByID({ collection: "workflow-mail-jobs", id, depth: 0 });
  const wait = async (lock: number) => {
    const end = Date.now() + 10000;
    while (
      !(
        await pool.query(
          "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted AND objid=$1 AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
          [lock],
        )
      ).rowCount
    ) {
      assert.ok(Date.now() < end, "actual PostgreSQL waiter");
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const originalFetch = globalThis.fetch,
    env = { ...process.env },
    now = Date.now;
  let calls = 0;
  Object.assign(process.env, {
    WORKFLOW_MAIL_ENABLED: "true",
    WORKFLOW_MAIL_API_KEY: "fictional-only",
    WORKFLOW_MAIL_FROM: "sender@example.invalid",
  });
  const neutral = () => {
    globalThis.fetch = async () => {
      calls++;
      return Response.json({ id: "fictional-review" });
    };
  };
  neutral();
  const failures: string[] = [];
  const run = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      console.log(`PASS C2 review ${name}`);
    } catch (e) {
      failures.push(name);
      console.error(`FAIL C2 review ${name}`, e);
    } finally {
      Date.now = now;
      neutral();
      await p.updateGlobal({ slug: "workflow-settings", data: { emailEnabled: true } });
    }
  };
  try {
    await run("actual COMMIT abort cannot authorize", async () => {
      const f = await make(),
        start = calls;
      let count = 0;
      const db = new Proxy(p.db, {
        get(target, key) {
          if (key !== "commitTransaction") return Reflect.get(target, key);
          return async (id: number | string) => {
            if (++count === 2) {
              try {
                await transactionSession(p, id).db.execute("SELECT 1/0");
              } catch {
                /* Real PostgreSQL transaction is aborted. */
              }
            }
            await p.db.commitTransaction(id);
            if (count === 2) await revoke(f);
          };
        },
      });
      const abort = new Proxy(p, {
        get(target, key) {
          return key === "db" ? db : Reflect.get(target, key);
        },
      });
      await dispatchCustomerAccessMail(abort, f.job, randomUUID());
      assert.equal(calls, start, "real aborted final COMMIT must never reach provider");
      assert.notEqual((await read(f.job.id)).status, "sent");
    });
    await run("real Payload source failure cannot overwrite winner", async () => {
      const f = await make(),
        hooks = p.collections["workflow-customer-notifications"].config.hooks!;
      const original = hooks.afterRead;
      let once = true,
        ready!: () => void,
        resume!: () => void;
      const entered = new Promise<void>((r) => (ready = r)),
        gate = new Promise<void>((r) => (resume = r));
      hooks.afterRead = [
        ...(original ?? []),
        ({ doc }) => {
          if (doc.id === f.n.id && once) {
            once = false;
            throw Error("Fictional real Payload afterRead failure");
          }
          return doc;
        },
      ];
      const paused = new Proxy(p, {
        get(target, key) {
          if (key !== "findByID") return Reflect.get(target, key);
          return async (args: Parameters<Payload["findByID"]>[0]) => {
            try {
              return await p.findByID(args);
            } catch (error) {
              if (
                args.collection === "workflow-customer-notifications" &&
                Number(args.id) === f.n.id
              ) {
                ready();
                await gate;
              }
              throw error;
            }
          };
        },
      });
      const loser = dispatchCustomerAccessMail(paused, f.job, randomUUID());
      try {
        await entered;
        await dispatchCustomerAccessMail(p, f.job, randomUUID());
        assert.equal((await read(f.job.id)).status, "sent");
        const before = await databaseFingerprints(pool);
        resume();
        await loser;
        assert.deepEqual(
          await databaseFingerprints(pool),
          before,
          "loser must not resurrect sent winner after Payload killed req.transactionID",
        );
      } finally {
        resume();
        await loser;
        hooks.afterRead = original;
      }
    });
    await run("workflow settings write waits final authorization", async () => {
      const f = await make(),
        start = calls;
      let count = 0,
        ready!: () => void,
        resume!: () => void;
      const entered = new Promise<void>((r) => (ready = r)),
        gate = new Promise<void>((r) => (resume = r));
      const paused = new Proxy(p, {
        get(target, key) {
          if (key !== "findGlobal") return Reflect.get(target, key);
          return async (args: Parameters<Payload["findGlobal"]>[0]) => {
            const value = await p.findGlobal(args);
            if (args.slug === "workflow-settings" && ++count === 2) {
              ready();
              await gate;
            }
            return value;
          };
        },
      });
      const send = dispatchCustomerAccessMail(paused, f.job, randomUUID());
      await entered;
      const off = p.updateGlobal({ slug: "workflow-settings", data: { emailEnabled: false } });
      try {
        const winner = await Promise.race([
          off.then(() => "committed"),
          wait(726281).then(() => "waiting"),
        ]);
        assert.equal(
          winner,
          "waiting",
          "settings off must not commit inside final-decision transaction",
        );
      } finally {
        resume();
        await Promise.all([send, off]);
      }
      assert.equal(calls, start + 1, "decision-first permitted send completes");
      await p.updateGlobal({ slug: "workflow-settings", data: { emailEnabled: true } });
      const second = await make(),
        before = calls;
      await p.updateGlobal({ slug: "workflow-settings", data: { emailEnabled: false } });
      await dispatchCustomerAccessMail(p, second.job, randomUUID());
      assert.equal(calls, before);
      assert.equal((await read(second.job.id)).attempts, 0);
    });
    for (const stage of ["source", "transport"] as const)
      await run(`deadline expires during ${stage}`, async () => {
        const f = await make(),
          start = calls;
        let count = 0,
          ready!: () => void,
          resume!: () => void;
        const entered = new Promise<void>((r) => (ready = r)),
          gate = new Promise<void>((r) => (resume = r));
        const blocker = await pool.connect();
        let held = false;
        const db = new Proxy(p.db, {
          get(target, key) {
            if (key !== "commitTransaction") return Reflect.get(target, key);
            return async (id: number | string) => {
              await p.db.commitTransaction(id);
              if (stage === "transport" && ++count === 2) {
                await blocker.query("BEGIN");
                await blocker.query("SELECT pg_advisory_xact_lock(726284)");
                held = true;
                ready();
                await gate;
              }
            };
          },
        });
        let globals = 0;
        const paused = new Proxy(p, {
          get(target, key) {
            if (key === "db") return db;
            if (key === "findGlobal")
              return async (args: Parameters<Payload["findGlobal"]>[0]) => {
                const value = await p.findGlobal(args);
                if (stage === "source" && args.slug === "workflow-settings" && ++globals === 2) {
                  ready();
                  await gate;
                }
                return value;
              };
            return Reflect.get(target, key);
          },
        });
        const send = dispatchCustomerAccessMail(paused, f.job, randomUUID());
        try {
          await entered;
          if (stage === "transport") {
            resume();
            await wait(726284);
          }
          Date.now = () => now() + 61000;
          if (held) {
            await blocker.query("COMMIT");
            held = false;
          }
          resume();
          await send;
          assert.equal(
            calls,
            start,
            "deadline must be checked after async reads and inside actual transport callback",
          );
          assert.notEqual((await read(f.job.id)).status, "sent");
        } finally {
          Date.now = now;
          resume();
          if (held) await blocker.query("ROLLBACK");
          blocker.release();
          await send;
        }
      });
    await run("missing lease deadline never approves", async () => {
      const f = await make(),
        lease = randomUUID();
      await p.update({
        collection: "workflow-mail-jobs",
        id: f.job.id,
        data: { status: "running", lease, leaseUntil: null, attempts: 1 },
      });
      assert.equal(await recheckCustomerMail(p, f.job.id, lease), false);
    });
    await run("prior unknown delivery stays uncertain on denial", async () => {
      for (const state of ["uncertain", "running"] as const)
        for (const boundary of ["normal", "attempts", "age"]) {
          const f = await make();
          await p.update({
            collection: "workflow-mail-jobs",
            id: f.job.id,
            data: {
              status: state,
              attempts: boundary === "attempts" ? 5 : 2,
              lease: randomUUID(),
              leaseUntil: new Date(0).toISOString(),
            },
          });
          if (boundary === "age")
            await pool.query("UPDATE workflow_mail_jobs SET created_at=$1 WHERE id=$2", [
              new Date(now() - 24 * 3600000).toISOString(),
              f.job.id,
            ]);
          await revoke(f);
          const j = await read(f.job.id);
          await dispatchCustomerAccessMail(p, j, randomUUID());
          const after = await read(j.id);
          assert.equal(after.status, "uncertain");
          assert.equal(after.nextAt, null);
          assert.equal(after.attempts, j.attempts);
        }
      const f = await make();
      await p.update({
        collection: "workflow-mail-jobs",
        id: f.job.id,
        data: { status: "uncertain", attempts: 2 },
      });
      const j = await read(f.job.id);
      let count = 0;
      const db = new Proxy(p.db, {
        get(target, key) {
          if (key !== "commitTransaction") return Reflect.get(target, key);
          return async (id: number | string) => {
            await p.db.commitTransaction(id);
            if (++count === 1) await revoke(f);
          };
        },
      });
      await dispatchCustomerAccessMail(
        new Proxy(p, {
          get(target, key) {
            return key === "db" ? db : Reflect.get(target, key);
          },
        }),
        j,
        randomUUID(),
      );
      const after = await read(j.id);
      assert.equal(after.status, "uncertain");
      assert.equal(after.nextAt, null);
      assert.equal(after.attempts, 3);
    });
    await run("original retry backoff and Retry-After", async () => {
      for (const attempt of [0, 1])
        for (const header of [undefined, "120"]) {
          const f = await make();
          await p.update({
            collection: "workflow-mail-jobs",
            id: f.job.id,
            data: { attempts: attempt },
          });
          const j = await read(f.job.id),
            start = now();
          globalThis.fetch = async () =>
            new Response("", {
              status: 503,
              headers: header ? { "Retry-After": header } : undefined,
            });
          await dispatchCustomerAccessMail(p, j, randomUUID());
          const after = await read(j.id),
            delta = Date.parse(after.nextAt!) - start,
            expected = header ? 120000 : 30000 * 2 ** attempt;
          assert.ok(
            delta >= expected && delta < expected + 3000,
            `backoff ${delta} expected ${expected}`,
          );
        }
    });
  } finally {
    globalThis.fetch = originalFetch;
    Date.now = now;
    for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k];
    Object.assign(process.env, env);
  }
  assert.deepEqual(failures, [], "all independent review regressions pass");
}

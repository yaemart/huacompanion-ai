import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { businessCase, businessCustomer, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { customerRead, markCustomerNotification } from "../../src/server/customer/service";
import { businessAction } from "../../src/server/business/service";
import { customerWorkflowRead } from "../../src/server/workflow/service";
export async function noticeReview(p: Payload, admin: Staff) {
  const errors: string[] = [];
  for (const [name, run] of [
    ["isolation", () => outerRaces(p, admin)],
    ["stable-pagination", () => stablePages(p, admin)],
    ["automatic-schema", () => schemaPush(p)],
  ] as const) {
    try {
      await run();
    } catch (error) {
      errors.push(name);
      console.error(`FAIL C1 review ${name}:`, error);
    }
  }
  assert.deepEqual(errors, [], "all C1 independent review findings must pass");
}
async function schemaPush(p: Payload) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const target = assertCrmTarget(process.env.DATABASE_URL ?? "");
  const name = `hua_crm_test_${randomUUID().replaceAll("-", "")}`;
  target.pathname = `/${name}`;
  assertCrmTarget(target.toString());
  await pool.query(`CREATE DATABASE "${name}"`);
  try {
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/helpers/customer-notice-schema-push.ts"],
      {
        stdio: "inherit",
        timeout: 120000,
        env: {
          ...process.env,
          DATABASE_URL: target.toString(),
          HUA_DEMO_SCHEMA_PUSH: "true",
          NODE_ENV: "development",
        },
      },
    );
  } finally {
    await pool.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()",
      [name],
    );
    await pool.query(`DROP DATABASE "${name}"`);
  }
}
async function stablePages(p: Payload, admin: Staff) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const customer = await businessCustomer(p),
    f = await businessCase(p, admin),
    ids: number[] = [];
  await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
  for (let i = 0; i < 101; i++)
    ids.push(
      (
        await p.create({
          collection: "workflow-customer-notifications",
          data: {
            key: randomUUID(),
            customer: customer.account.id,
            inquiry: f.inquiry.id,
            serviceCase: f.c.id,
            type: "case-stage",
            title: "Business update",
          },
        })
      ).id,
    );
  await pool.query(
    "UPDATE workflow_customer_notifications SET created_at='2026-01-01T00:00:00Z' WHERE customer_id=$1",
    [customer.account.id],
  );
  const ordered = new Proxy(p, {
    get(target, key) {
      if (key !== "find") return Reflect.get(target, key);
      return async (args: Parameters<Payload["find"]>[0]) => {
        if (args.collection === "workflow-customer-notifications")
          assert.deepEqual(
            args.sort,
            ["-createdAt", "-id"],
            "public array requires unique tie order",
          );
        return p.find(args);
      };
    },
  });
  const rows = await customerWorkflowRead(ordered, customer.identity);
  assert.deepEqual(
    rows.map((n) => n.id),
    ids.reverse(),
  );
  assert.equal(new Set(rows.map((n) => n.id)).size, 101);
  console.log(
    "PASS C1 review: public compatibility array has complete unique stable order across101 equal timestamps",
  );
}
async function outerRaces(p: Payload, admin: Staff) {
  const pool = (p.db as unknown as PostgresAdapter).pool,
    failures: string[] = [];
  const db = new Proxy(p.db, {
    get(target, key) {
      if (key !== "beginTransaction") return Reflect.get(target, key);
      return (options?: Record<string, unknown>) =>
        p.db.beginTransaction(options ?? { isolationLevel: "repeatable read" });
    },
  });
  const rr = new Proxy(p, {
    get(target, key) {
      return key === "db" ? db : Reflect.get(target, key);
    },
  });
  for (const mode of ["read", "mark", "emit"] as const) {
    const customer = await businessCustomer(p),
      f = await businessCase(p, admin);
    const grant = await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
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
    let ready!: () => void, release!: () => void;
    const entered = new Promise<void>((r) => (ready = r)),
      gate = new Promise<void>((r) => (release = r));
    const writer = accessTransaction(p, "write", async (req) => {
      await p.update({
        collection: "customer-grant-sources",
        id: grant.source.id,
        context: { customerAccessWriteToken },
        req,
        data: {
          revokedAt: new Date().toISOString(),
          revokedBy: admin.id,
          revocationReason: "Fictional RR race",
        },
      });
      ready();
      await gate;
    });
    await entered;
    let readReady!: () => void, readRelease!: () => void;
    const readEntered = new Promise<void>((r) => (readReady = r)),
      readGate = new Promise<void>((r) => (readRelease = r));
    const paused = new Proxy(rr, {
      get(target, key) {
        if (key !== "findByID") return Reflect.get(target, key);
        return async (args: Parameters<Payload["findByID"]>[0]) => {
          if (args.collection === "customer-sessions") {
            readReady();
            await readGate;
          }
          return p.findByID(args);
        };
      },
    });
    const result =
      mode === "read"
        ? customerRead(paused, customer.identity, new URLSearchParams("resource=notifications"))
        : mode === "mark"
          ? markCustomerNotification(paused, customer.identity, n.id)
          : businessAction(
              rr,
              { ...admin, collection: "staff" },
              {
                action: "summary",
                id: f.c.id,
                revision: f.c.revision,
                key: randomUUID(),
                customerSummary: "Fictional public progress",
              },
            );
    const settled = result.then(
      (value) => ({ value, error: null }),
      (error: unknown) => ({ value: null, error }),
    );
    try {
      const deadline = Date.now() + 10000;
      while (
        !(
          await pool.query(
            "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=726281 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
          )
        ).rowCount
      ) {
        assert.ok(Date.now() < deadline, "actual public wrapper RR lock waiter");
        await new Promise((r) => setTimeout(r, 10));
      }
      release();
      await writer;
      let snapshot: Awaited<ReturnType<typeof databaseFingerprints>> | undefined;
      if (mode !== "emit") {
        await readEntered;
        snapshot = await databaseFingerprints(pool);
        readRelease();
      }
      const outcome = await settled;
      if (snapshot) assert.deepEqual(await databaseFingerprints(pool), snapshot);
      if (mode === "read") {
        assert.equal(outcome.error, null);
        assert.equal(
          (outcome.value as { docs: unknown[] }).docs.length,
          0,
          "outer public read must see committed revocation under RR defaults",
        );
      }
      if (mode === "mark") {
        assert.equal(
          (outcome.error as { status?: number } | null)?.status,
          404,
          "outer mark must reject after committed revocation under RR defaults",
        );
        assert.equal(
          (await p.findByID({ collection: "workflow-customer-notifications", id: n.id })).readAt,
          null,
        );
      }
      if (mode === "emit") {
        assert.equal(outcome.error, null);
        const notices = await p.find({
          collection: "workflow-customer-notifications",
          where: { customer: { equals: customer.account.id } },
          limit: 100,
        });
        assert.deepEqual(
          notices.docs.map((d) => d.id),
          [n.id],
          "staff business transaction must not select a revoked recipient from RR snapshot",
        );
      }
    } catch (error) {
      failures.push(mode);
      console.error(`FAIL outer ${mode} RR race:`, error);
    } finally {
      release();
      readRelease();
      await Promise.allSettled([writer, settled]);
    }
  }
  assert.deepEqual(
    failures,
    [],
    "all public/producer outer transactions must use current committed authorization",
  );
  console.log(
    "PASS C1 review: actual customerRead/markCustomerNotification/businessAction wait then see revocation under repeatable-read defaults",
  );
}

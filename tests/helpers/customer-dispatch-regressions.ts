import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { businessCase, businessCustomer, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import {
  claimCustomerAccessMail,
  recheckCustomerMail,
  dispatchCustomerAccessMail,
} from "../../src/server/customer/access-dispatch";
import { withLocalTransport } from "../../src/server/local-mail-dispatch";
import { customerNotificationText } from "../../src/lib/workflow";
export async function dispatchRegressions(p: Payload, admin: Staff) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const advance = () =>
    pool.query(
      "UPDATE local_mail_dispatch SET next_at=clock_timestamp()-interval '1 second' WHERE owner IS NULL",
    );
  const release = (lease: string) =>
    withLocalTransport(p, `workflow:${lease}`, async () => ({ status: "disabled" }));
  const make = async (legacy = false) => {
    await advance();
    const customer = await businessCustomer(p, !legacy),
      f = await businessCase(p, admin);
    const grant = await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
    if (legacy)
      await p.create({
        collection: "customer-inquiry-links",
        data: {
          customer: customer.account.id,
          inquiry: f.inquiry.id,
          active: true,
          dedupe: randomUUID(),
          verifiedBy: admin.id,
          verifiedAt: new Date().toISOString(),
          verificationReason: "Fictional dispatch legacy",
        },
      });
    const n = await p.create({
      collection: "workflow-customer-notifications",
      data: {
        key: randomUUID(),
        customer: customer.account.id,
        inquiry: f.inquiry.id,
        serviceCase: legacy ? undefined : f.c.id,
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
  const revoke = async (f: Awaited<ReturnType<typeof make>>) =>
    accessTransaction(p, "write", (req) =>
      p.update({
        collection: "customer-grant-sources",
        id: f.grant.source.id,
        context: { customerAccessWriteToken },
        req,
        data: {
          revokedAt: new Date().toISOString(),
          revokedBy: admin.id,
          revocationReason: "Fictional dispatch test revocation",
        },
      }),
    );
  const read = (id: number) => p.findByID({ collection: "workflow-mail-jobs", id, depth: 0 });
  const env = { ...process.env },
    originalFetch = globalThis.fetch;
  let calls = 0;
  Object.assign(process.env, {
    WORKFLOW_MAIL_ENABLED: "true",
    WORKFLOW_MAIL_API_KEY: "fictional-only",
    WORKFLOW_MAIL_FROM: "sender@example.invalid",
  });
  await p.updateGlobal({ slug: "workflow-settings", data: { emailEnabled: true } });
  globalThis.fetch = async () => {
    calls++;
    return Response.json({ id: "fictional" });
  };
  try {
    // A successful final decision is the authorization linearization point, outside transport locks.
    for (const legacy of [false, true]) {
      const f = await make(legacy);
      let message: Record<string, unknown> | undefined,
        key: string | null = null;
      globalThis.fetch = async (_url, args) => {
        calls++;
        message = JSON.parse(String(args?.body));
        key = new Headers(args?.headers).get("Idempotency-Key");
        assert.equal(
          (
            await pool.query(
              "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND granted AND objid IN(726281,726283,726282) AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
            )
          ).rowCount,
          0,
          "no business/customer/claim locks across provider",
        );
        if (!legacy) await revoke(f);
        return Response.json({ id: "fictional-approved" });
      };
      await dispatchCustomerAccessMail(p, f.job, randomUUID());
      const copy = customerNotificationText(f.f.inquiry.locale);
      assert.deepEqual(message, {
        from: process.env.WORKFLOW_MAIL_FROM,
        to: [f.customer.account.email],
        subject: copy.subject,
        text: `${copy.text}\n${process.env.APP_URL}/${copy.locale}/account`,
      });
      assert.equal(key, f.job.key);
      assert.equal((await read(f.job.id)).status, "sent");
      assert.equal((await read(f.job.id)).attempts, 1);
      const before = await databaseFingerprints(pool);
      assert.equal(
        (await claimCustomerAccessMail(p, f.job.id, (await read(f.job.id)).updatedAt, randomUUID()))
          .kind,
        "skip",
      );
      assert.deepEqual(await databaseFingerprints(pool), before);
    }
    // Pause after the claim COMMIT, so revocation commits before final recheck without deadlocking.
    for (const mode of ["view", "disable", "email-change", "source-error", "age"] as const) {
      const f = await make();
      let ready!: () => void,
        resume!: () => void,
        count = 0;
      const entered = new Promise<void>((r) => (ready = r)),
        gate = new Promise<void>((r) => (resume = r));
      let failSource = false;
      const db = new Proxy(p.db, {
        get(target, key) {
          if (key !== "commitTransaction") return Reflect.get(target, key);
          return async (id: number | string) => {
            await p.db.commitTransaction(id);
            if (++count === 1) {
              ready();
              await gate;
            }
          };
        },
      });
      const paused = new Proxy(p, {
        get(target, key) {
          if (key === "db") return db;
          if (key === "findByID")
            return async (args: Parameters<Payload["findByID"]>[0]) => {
              if (failSource && args.collection === "workflow-customer-notifications")
                throw Error("fictional final source read");
              return p.findByID(args);
            };
          return Reflect.get(target, key);
        },
      });
      const start = calls,
        send = dispatchCustomerAccessMail(paused, f.job, randomUUID());
      await entered;
      try {
        if (mode === "view") await revoke(f);
        if (mode === "disable")
          await p.update({
            collection: "customer-accounts",
            id: f.customer.account.id,
            data: { active: false },
          });
        if (mode === "email-change")
          await p.update({
            collection: "customer-accounts",
            id: f.customer.account.id,
            data: { email: `${randomUUID()}@example.invalid` },
          });
        if (mode === "source-error") failSource = true;
        if (mode === "age")
          await pool.query("UPDATE workflow_mail_jobs SET created_at=$1 WHERE id=$2", [
            new Date(Date.now() - 24 * 3600000).toISOString(),
            f.job.id,
          ]);
      } finally {
        resume();
      }
      await send;
      assert.equal(calls, start);
      const j = await read(f.job.id);
      assert.equal(j.attempts, 1);
      assert.equal(
        j.status,
        mode === "source-error" ? "retry" : mode === "age" ? "uncertain" : "disabled",
      );
      assert.equal(j.lease, null);
      assert.equal((await pool.query("SELECT owner FROM local_mail_dispatch")).rows[0].owner, null);
    }
    // Source faults do not reserve transport or consume attempts; later healthy jobs still send.
    for (const status of ["queued", "retry", "uncertain", "running"] as const) {
      const f = await make();
      await p.update({
        collection: "workflow-mail-jobs",
        id: f.job.id,
        data: {
          status,
          lease: status === "running" ? randomUUID() : null,
          leaseUntil: status === "running" ? new Date(0).toISOString() : null,
        },
      });
      const j = await read(f.job.id),
        before = (await pool.query("SELECT * FROM local_mail_dispatch")).rows;
      const failed = new Proxy(p, {
        get(target, key) {
          if (key !== "findByID") return Reflect.get(target, key);
          return async (args: Parameters<Payload["findByID"]>[0]) => {
            if (args.collection === "workflow-customer-notifications")
              throw Error("Fictional source error");
            return p.findByID(args);
          };
        },
      });
      assert.equal(
        (await claimCustomerAccessMail(failed, j.id, j.updatedAt, randomUUID())).kind,
        "deferred",
      );
      const after = await read(j.id);
      assert.equal(after.attempts, 0);
      assert.equal(after.status, ["uncertain", "running"].includes(status) ? "uncertain" : "retry");
      assert.equal(after.lease, null);
      assert.deepEqual((await pool.query("SELECT * FROM local_mail_dispatch")).rows, before);
    }
    // Concurrent claims, stale versions, stale lease and grant/account changes after a real lock wait.
    {
      const f = await make(),
        a = randomUUID(),
        b = randomUUID();
      const claims = await Promise.all([
        claimCustomerAccessMail(p, f.job.id, f.job.updatedAt, a),
        claimCustomerAccessMail(p, f.job.id, f.job.updatedAt, b),
      ]);
      assert.deepEqual(claims.map((c) => c.kind).sort(), ["claimed", "skip"]);
      assert.equal((await read(f.job.id)).attempts, 1);
      const winner = claims.find((c) => c.kind === "claimed")!;
      if (winner.kind !== "claimed") throw Error();
      const before = await databaseFingerprints(pool);
      assert.equal(await recheckCustomerMail(p, f.job.id, "stale-lease"), false);
      assert.deepEqual(await databaseFingerprints(pool), before);
      await release(winner.lease);
    }
    for (const mode of ["view", "disable", "logout"] as const) {
      const f = await make();
      let ready!: () => void, resume!: () => void;
      const entered = new Promise<void>((r) => (ready = r)),
        gate = new Promise<void>((r) => (resume = r));
      const writer = accessTransaction(p, "write", async (req) => {
        if (mode === "view")
          await p.update({
            collection: "customer-grant-sources",
            id: f.grant.source.id,
            req,
            context: { customerAccessWriteToken },
            data: {
              revokedAt: new Date().toISOString(),
              revokedBy: admin.id,
              revocationReason: "Fictional waiting claim",
            },
          });
        if (mode === "disable")
          await p.update({
            collection: "customer-accounts",
            id: f.customer.account.id,
            req,
            data: { active: false },
          });
        if (mode === "logout")
          await p.update({
            collection: "customer-sessions",
            id: f.customer.session.id,
            req,
            data: { revokedAt: new Date().toISOString() },
          });
        ready();
        await gate;
      });
      await entered;
      const lease = randomUUID(),
        claim = claimCustomerAccessMail(p, f.job.id, f.job.updatedAt, lease);
      try {
        const deadline = Date.now() + 10000;
        while (
          !(
            await pool.query(
              "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted AND objid=726281 AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
            )
          ).rowCount
        ) {
          assert.ok(Date.now() < deadline, "actual waiting claim281");
          await new Promise((r) => setTimeout(r, 10));
        }
      } finally {
        resume();
      }
      await writer;
      const result = await claim;
      assert.equal(result.kind, mode === "logout" ? "claimed" : "disabled");
      assert.equal((await read(f.job.id)).attempts, mode === "logout" ? 1 : 0);
      if (result.kind === "claimed") await release(lease);
    }
    {
      const f = await make(),
        lease = randomUUID();
      let ready!: () => void, resume!: () => void;
      const entered = new Promise<void>((r) => (ready = r)),
        gate = new Promise<void>((r) => (resume = r));
      let pausedOnce = false;
      const db = new Proxy(p.db, {
        get(target, key) {
          if (key !== "commitTransaction") return Reflect.get(target, key);
          return async (id: number | string) => {
            if (!pausedOnce) {
              pausedOnce = true;
              ready();
              await gate;
            }
            await p.db.commitTransaction(id);
          };
        },
      });
      const held = new Proxy(p, {
        get(target, key) {
          return key === "db" ? db : Reflect.get(target, key);
        },
      });
      const claim = claimCustomerAccessMail(held, f.job.id, f.job.updatedAt, lease);
      await entered;
      const { logoutCustomer } = await import("../../src/server/customer/service");
      const { customerCookie } = await import("../../src/lib/customer");
      const logout = logoutCustomer(
        p,
        new Headers({ cookie: `${customerCookie}=${f.customer.token}` }),
      );
      try {
        const deadline = Date.now() + 10000;
        while (
          !(
            await pool.query(
              "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted AND objid=726281 AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
            )
          ).rowCount
        ) {
          assert.ok(Date.now() < deadline, "actual native customer logout waits for claim");
          await new Promise((r) => setTimeout(r, 10));
        }
      } finally {
        resume();
      }
      assert.equal((await claim).kind, "claimed");
      await logout;
      assert.ok(
        (await p.findByID({ collection: "customer-sessions", id: f.customer.session.id }))
          .revokedAt,
      );
      assert.equal(
        await recheckCustomerMail(p, f.job.id, lease),
        true,
        "logout is not business-mail permission revocation",
      );
      await release(lease);
    }
    // Provider results preserve key, unknown delivery and 23h/five-attempt boundaries.
    for (const result of ["retry", "uncertain", "throw"] as const) {
      const f = await make();
      globalThis.fetch = async (_url, args) => {
        calls++;
        assert.equal(new Headers(args?.headers).get("Idempotency-Key"), f.job.key);
        if (result === "throw") throw Error("fictional lost provider response");
        return new Response("", { status: result === "retry" ? 503 : 409 });
      };
      await dispatchCustomerAccessMail(p, f.job, randomUUID());
      assert.equal((await read(f.job.id)).status, result === "retry" ? "retry" : "uncertain");
      assert.equal((await read(f.job.id)).attempts, 1);
    }
    for (const status of ["queued", "uncertain", "running"] as const)
      for (const boundary of ["attempts", "age"]) {
        const f = await make();
        await p.update({
          collection: "workflow-mail-jobs",
          id: f.job.id,
          data: {
            status,
            attempts: boundary === "attempts" ? 5 : 2,
            leaseUntil: new Date(0).toISOString(),
          },
        });
        if (boundary === "age")
          await pool.query("UPDATE workflow_mail_jobs SET created_at=$1 WHERE id=$2", [
            new Date(Date.now() - 24 * 3600000).toISOString(),
            f.job.id,
          ]);
        const j = await read(f.job.id),
          before = calls,
          dispatch = (await pool.query("SELECT * FROM local_mail_dispatch")).rows;
        await dispatchCustomerAccessMail(p, j, randomUUID());
        const after = await read(j.id);
        assert.equal(after.attempts, j.attempts);
        assert.equal(after.status, status === "queued" ? "failed" : "uncertain");
        assert.equal(after.nextAt, null);
        assert.equal(calls, before);
        assert.deepEqual((await pool.query("SELECT * FROM local_mail_dispatch")).rows, dispatch);
      }
    for (const failCommit of [2, 3, 4]) {
      const f = await make();
      let count = 0,
        transports = 0;
      globalThis.fetch = async () => {
        transports++;
        return Response.json({ id: "fictional-commit" });
      };
      const db = new Proxy(p.db, {
        get(target, key) {
          if (key !== "commitTransaction") return Reflect.get(target, key);
          return async (id: number | string) => {
            await p.db.commitTransaction(id);
            if (++count === failCommit) throw Error("fictional commit response loss");
          };
        },
      });
      const lost = new Proxy(p, {
        get(target, key) {
          return key === "db" ? db : Reflect.get(target, key);
        },
      });
      await dispatchCustomerAccessMail(lost, f.job, randomUUID());
      const after = await read(f.job.id);
      assert.equal(transports, failCommit === 2 ? 0 : 1);
      assert.equal(after.attempts, 1);
      assert.equal(
        after.status,
        failCommit === 2 ? "retry" : failCommit === 3 ? "uncertain" : "sent",
        "transport commit loss after provider must retain uncertain delivery",
      );
    }
    {
      const a = await make(),
        b = await make(),
        start = calls;
      globalThis.fetch = async () => {
        calls++;
        return Response.json({ id: "fictional-later-job" });
      };
      const selected = new Proxy(p, {
        get(target, key) {
          if (key === "find")
            return async (args: Parameters<Payload["find"]>[0]) =>
              p.find(
                args.collection === "workflow-mail-jobs"
                  ? { ...args, where: { and: [args.where!, { id: { in: [a.job.id, b.job.id] } }] } }
                  : args,
              );
          if (key === "findByID")
            return async (args: Parameters<Payload["findByID"]>[0]) => {
              if (
                args.collection === "workflow-customer-notifications" &&
                Number(args.id) === a.n.id
              )
                throw Error("fictional selected customer source fault");
              return p.findByID(args);
            };
          return Reflect.get(target, key);
        },
      });
      const { runWorkflowJobs } = await import("../../src/server/workflow/service");
      assert.equal((await runWorkflowJobs(selected)).processed, 2);
      assert.equal(calls, start + 1);
      assert.equal((await read(a.job.id)).attempts, 0);
      assert.equal((await read(a.job.id)).status, "retry");
      assert.equal((await read(b.job.id)).status, "sent");
    }
    // Admission/update/commit acknowledgement faults cannot call provider; retry retains original key.
    for (const fault of ["admit", "update", "commit"] as const) {
      const f = await make(),
        lease = randomUUID(),
        before = calls;
      let once = true;
      const db = new Proxy(p.db, {
        get(target, key) {
          if (key !== "commitTransaction") return Reflect.get(target, key);
          return async (id: number | string) => {
            await p.db.commitTransaction(id);
            if (fault === "commit" && once) {
              once = false;
              throw Error("fictional committed response loss");
            }
          };
        },
      });
      const failing = new Proxy(p, {
        get(target, key) {
          if (key === "db") return db;
          if (key === "update")
            return async (args: Parameters<Payload["update"]>[0]) => {
              if (args.collection === "workflow-mail-jobs" && fault === "update")
                throw Error("Fictional claim write fault");
              return p.update(args);
            };
          return Reflect.get(target, key);
        },
      });
      let trigger = false;
      if (fault === "admit") {
        await pool.query(
          "CREATE FUNCTION c2_admit_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fictional admission fault'; END $$",
        );
        await pool.query(
          "CREATE TRIGGER c2_admit_fault BEFORE INSERT OR UPDATE ON local_mail_dispatch FOR EACH ROW EXECUTE FUNCTION c2_admit_fault()",
        );
        trigger = true;
      }
      try {
        await dispatchCustomerAccessMail(failing, f.job, lease);
      } finally {
        if (trigger) {
          await pool.query("DROP TRIGGER c2_admit_fault ON local_mail_dispatch");
          await pool.query("DROP FUNCTION c2_admit_fault()");
        }
      }
      assert.equal(calls, before);
      const after = await read(f.job.id);
      assert.equal(after.attempts, fault === "commit" ? 1 : 0);
      if (fault === "commit") assert.equal(after.status, "running");
    }
    console.log(
      "PASS C2: final recheck/approved-first, exact legacy copy, source faults, claims/stale leases, actual lock wait revoke/disable/logout, provider/commit faults and original window",
    );
  } finally {
    globalThis.fetch = originalFetch;
    for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k];
    Object.assign(process.env, env);
  }
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { confirmFixture } from "./customer-confirm-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { confirmAccessQuote } from "../../src/server/customer/business-confirm";
import { customerTransaction } from "../../src/server/customer/service";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
export async function confirmRaces(p: Payload, admin: Staff) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const wait = async () => {
    const deadline = Date.now() + 10000;
    while (
      !(
        await pool.query(
          "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=726281 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
        )
      ).rowCount
    ) {
      assert.ok(Date.now() < deadline, "actual PostgreSQL281 waiter");
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  for (const mode of [
    "confirm",
    "view",
    "logout",
    "disable",
    "unverified",
    "withdraw",
    "expired",
    "replaced",
    "changed-version",
  ]) {
    const f = await confirmFixture(p, admin);
    let releaseWriter!: () => void,
      writerReady!: () => void,
      releaseRead!: () => void,
      readReady!: () => void;
    const writerGate = new Promise<void>((r) => (releaseWriter = r)),
      writerEntered = new Promise<void>((r) => (writerReady = r)),
      readGate = new Promise<void>((r) => (releaseRead = r)),
      readEntered = new Promise<void>((r) => (readReady = r));
    const writer = customerTransaction(p, async (req) => {
      if (mode === "confirm" || mode === "view")
        await p.update({
          collection: "customer-grant-sources",
          id: f[mode].source.id,
          context: { customerAccessWriteToken },
          req,
          data: {
            revokedAt: new Date().toISOString(),
            revokedBy: admin.id,
            revocationReason: "Fictional concurrency revocation",
          },
        });
      if (mode === "logout")
        await p.update({
          collection: "customer-sessions",
          id: f.customer.session.id,
          req,
          data: { revokedAt: new Date().toISOString() },
        });
      if (mode === "disable" || mode === "unverified")
        await p.update({
          collection: "customer-accounts",
          id: f.customer.account.id,
          req,
          data: mode === "disable" ? { active: false } : { verifiedAt: null },
        });
      if (mode === "withdraw" || mode === "expired" || mode === "changed-version")
        await p.update({
          collection: "service-quotes",
          id: f.quote.id,
          req,
          data:
            mode === "withdraw"
              ? { status: "withdrawn" }
              : mode === "expired"
                ? { expiresAt: new Date(0).toISOString() }
                : { title: "Fictional edited quote" },
        });
      if (mode === "replaced") {
        const next = await p.create({
          collection: "service-quotes",
          req,
          data: {
            serviceCase: f.c.id,
            dedupe: randomUUID(),
            revision: 2,
            status: "sent",
            title: "Fictional replacement",
            scope: "scope",
            included: "included",
            excluded: "excluded",
            terms: "terms",
            currency: "CNY",
            lines: [{ label: "Public help", quantity: 1, unitMinor: 10000 }],
            totalMinor: 10000,
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
            sentAt: new Date().toISOString(),
            createdBy: admin.id,
          },
        });
        await p.update({
          collection: "service-cases",
          id: f.c.id,
          req,
          data: { latestQuote: next.id },
        });
      }
      writerReady();
      await writerGate;
    });
    await writerEntered;
    const paused = new Proxy(p, {
      get(target, key) {
        if (key !== "findByID") return Reflect.get(target, key);
        return async (args: Parameters<Payload["findByID"]>[0]) => {
          if (args.collection === "customer-sessions") {
            readReady();
            await readGate;
          }
          return target.findByID(args);
        };
      },
    });
    const confirming = confirmAccessQuote(paused, f.customer.identity, f.input).then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
    try {
      await wait();
    } finally {
      releaseWriter();
    }
    await writer;
    await readEntered;
    const before = await databaseFingerprints(pool);
    releaseRead();
    const result = await confirming;
    assert.ok("error" in result);
    assert.equal(
      result.error.status,
      ["confirm", "view"].includes(mode)
        ? 404
        : ["logout", "disable", "unverified"].includes(mode)
          ? 401
          : 409,
      mode,
    );
    assert.deepEqual(await databaseFingerprints(pool), before, `zero writes after ${mode}`);
  }
  const same = await confirmFixture(p, admin);
  const result = await Promise.all([
    confirmAccessQuote(p, same.customer.identity, same.input),
    confirmAccessQuote(p, same.customer.identity, same.input),
  ]);
  assert.equal(result.filter((r) => r.duplicate).length, 1);
  assert.equal(
    (await p.count({ collection: "service-events", where: { serviceCase: { equals: same.c.id } } }))
      .totalDocs,
    1,
  );
  const different = await confirmFixture(p, admin);
  const races = await Promise.allSettled([
    confirmAccessQuote(p, different.customer.identity, different.input),
    confirmAccessQuote(p, different.customer.identity, { ...different.input, key: randomUUID() }),
  ]);
  assert.equal(races.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    (races.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.status,
    409,
  );
  const approved = await confirmFixture(p, admin);
  let release!: () => void, ready!: () => void;
  const gate = new Promise<void>((r) => (release = r)),
    entered = new Promise<void>((r) => (ready = r));
  const paused = new Proxy(p, {
    get(target, key) {
      if (key !== "create") return Reflect.get(target, key);
      return async (args: Parameters<Payload["create"]>[0]) => {
        if (args.collection === "service-events") {
          ready();
          await gate;
        }
        return target.create(args);
      };
    },
  });
  const confirming = confirmAccessQuote(paused, approved.customer.identity, approved.input);
  await entered;
  const revoking = customerTransaction(p, (req) =>
    p.update({
      collection: "customer-grant-sources",
      id: approved.confirm.source.id,
      context: { customerAccessWriteToken },
      req,
      data: {
        revokedAt: new Date().toISOString(),
        revokedBy: admin.id,
        revocationReason: "Fictional approved-first revoke",
      },
    }),
  );
  try {
    await wait();
  } finally {
    release();
  }
  assert.deepEqual(await confirming, { case: approved.c.id, quote: approved.quote.id });
  await revoking;
  const before = await databaseFingerprints(pool);
  await assert.rejects(() => confirmAccessQuote(p, approved.customer.identity, approved.input), {
    status: 404,
  });
  assert.deepEqual(await databaseFingerprints(pool), before);
  console.log(
    "PASS B3b races: actual PG wait revoke confirm/view, logout, disabled/unverified, withdraw/expiry/version/replacement; same/different keys and approved-first completion",
  );
}

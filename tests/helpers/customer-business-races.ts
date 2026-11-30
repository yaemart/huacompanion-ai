import assert from "node:assert/strict";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { businessCustomer, businessCase, businessGrant } from "./customer-business-fixture";
import { customerTransaction } from "../../src/server/customer/service";
import { readAccessCases } from "../../src/server/customer/business-projection";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { databaseFingerprints } from "./database-fingerprints";
export async function businessReadRaces(p: Payload, admin: Staff) {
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
      assert.ok(Date.now() < deadline, "expected actual PG281 waiter");
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  for (const mode of ["revoke", "logout", "disable"]) {
    const customer = await businessCustomer(p),
      f = await businessCase(p, admin);
    const g = await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
    let release!: () => void, ready!: () => void;
    const gate = new Promise<void>((r) => (release = r)),
      entered = new Promise<void>((r) => (ready = r));
    const writer = customerTransaction(p, async (req) => {
      if (mode === "revoke")
        await p.update({
          collection: "customer-grant-sources",
          id: g.source.id,
          req,
          context: { customerAccessWriteToken },
          data: {
            revokedAt: new Date().toISOString(),
            revokedBy: admin.id,
            revocationReason: "Fictional wait revoke",
          },
        });
      if (mode === "logout")
        await p.update({
          collection: "customer-sessions",
          id: customer.session.id,
          req,
          data: { revokedAt: new Date().toISOString() },
        });
      if (mode === "disable")
        await p.update({
          collection: "customer-accounts",
          id: customer.account.id,
          req,
          data: { active: false },
        });
      ready();
      await gate;
    });
    await entered;
    const reading = readAccessCases(p, customer.identity, { page: 1, limit: 25 }).then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
    try {
      await wait();
    } finally {
      release();
    }
    await writer;
    const result = await reading;
    if (mode === "revoke") {
      assert.ok("value" in result);
      assert.equal(result.value.totalDocs, 0);
    } else {
      assert.ok("error" in result);
      assert.equal(result.error.status, 401);
    }
    const before = await databaseFingerprints(pool);
    if (mode === "revoke")
      assert.equal(
        (await readAccessCases(p, customer.identity, { page: 1, limit: 25 })).totalDocs,
        0,
      );
    else
      await assert.rejects(() => readAccessCases(p, customer.identity, { page: 1, limit: 25 }), {
        status: 401,
      });
    assert.deepEqual(await databaseFingerprints(pool), before);
  }
  const customer = await businessCustomer(p),
    f = await businessCase(p, admin);
  const g = await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
  let release!: () => void, ready!: () => void;
  const gate = new Promise<void>((r) => (release = r)),
    entered = new Promise<void>((r) => (ready = r));
  const paused = new Proxy(p, {
    get(target, key) {
      if (key !== "find") return Reflect.get(target, key);
      return async (args: Parameters<Payload["find"]>[0]) => {
        if (args.collection === "service-cases") {
          ready();
          await gate;
        }
        return target.find(args);
      };
    },
  });
  const reading = readAccessCases(paused, customer.identity, { page: 1, limit: 25 });
  await entered;
  const writer = customerTransaction(p, (req) =>
    p.update({
      collection: "customer-grant-sources",
      id: g.source.id,
      req,
      context: { customerAccessWriteToken },
      data: {
        revokedAt: new Date().toISOString(),
        revokedBy: admin.id,
        revocationReason: "Fictional approved read completes",
      },
    }),
  );
  try {
    await wait();
  } finally {
    release();
  }
  assert.equal((await reading).totalDocs, 1);
  await writer;
  assert.equal((await readAccessCases(p, customer.identity, { page: 1, limit: 25 })).totalDocs, 0);
  console.log(
    "PASS B3a races: actual PG281 wait revoke/logout/disable and approved read before revocation",
  );
}

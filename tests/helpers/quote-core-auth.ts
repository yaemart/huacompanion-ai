import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { PayloadRequest } from "payload";
import { businessTransaction } from "../../src/server/business/service";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import {
  authenticateQuoteV3Customer,
  currentQuoteV3Customer,
} from "../../src/server/customer/quote-v3-auth";
import { authenticateCrm, currentNativeActor } from "../../src/server/crm/access";
import { customerTransaction } from "../../src/server/customer/service";
import { businessCustomer } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import type { quotePrivateFixture } from "./quote-private-fixture";

export async function quoteCoreAuth(
  f: Awaited<ReturnType<typeof quotePrivateFixture>>,
  db: pg.Client,
) {
  const p = f.p,
    pool = (p.db as unknown as PostgresAdapter).pool;
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  const customer = await businessCustomer(p);
  const headers = new Headers({ cookie: `hua-customer=${customer.token}` });
  const principal = await authenticateQuoteV3Customer(p, headers);
  assert.ok(Object.isFrozen(principal));
  assert.ok(!JSON.stringify(principal).includes(customer.token));
  headers.set("cookie", "hua-customer=" + "0".repeat(64));
  await quoteV3Transaction(
    p,
    async (req) => {
      assert.equal((await currentQuoteV3Customer(p, principal, req)).id, customer.account.id);
      for (const fake of [
        customer.identity,
        { ...principal },
        JSON.parse(JSON.stringify(principal)),
      ])
        await assert.rejects(() => currentQuoteV3Customer(p, fake, req), { status: 401 });
      await assert.rejects(() => currentQuoteV3Customer(Object.create(p), principal, req), {
        status: 401,
      });
    },
    { readOnly: true },
  );
  await assert.rejects(() => authenticateQuoteV3Customer(p, new Headers()), { status: 401 });
  await assert.rejects(
    () => authenticateQuoteV3Customer(p, new Headers({ cookie: "hua-customer=invalid" })),
    { status: 401 },
  );

  async function wait281(key = 726281) {
    const deadline = Date.now() + 6000;
    while (
      !(
        await pool.query(
          `SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=$1
      AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`,
          [key],
        )
      ).rowCount
    )
      assert.ok(Date.now() < deadline, "expected actual PG281 wait");
  }
  for (const mode of ["logout", "rebind", "disable"] as const) {
    const c = await businessCustomer(p),
      other = await businessCustomer(p);
    const identity = await authenticateQuoteV3Customer(
      p,
      new Headers({ cookie: `hua-customer=${c.token}` }),
    );
    let release!: () => void, reached!: () => void;
    const resume = new Promise<void>((r) => {
      release = r;
    });
    const entered = new Promise<void>((r) => {
      reached = r;
    });
    const writer = customerTransaction(p, async (req) => {
      if (mode === "disable")
        await p.update({
          collection: "customer-accounts",
          id: c.account.id,
          req,
          data: { active: false },
        });
      else
        await p.update({
          collection: "customer-sessions",
          id: c.session.id,
          req,
          data:
            mode === "logout"
              ? { revokedAt: new Date().toISOString() }
              : { customer: other.account.id },
        });
      reached();
      await resume;
    });
    await entered;
    const reading = quoteV3Transaction(p, (req) => currentQuoteV3Customer(p, identity, req)).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    try {
      await wait281();
    } finally {
      release();
    }
    await writer;
    const outcome = await reading;
    assert.ok("error" in outcome);
    assert.equal((outcome.error as { status: number }).status, 401, mode);
    const committed = await databaseFingerprints(db);
    await assert.rejects(
      () => quoteV3Transaction(p, (req) => currentQuoteV3Customer(p, identity, req)),
      { status: 401 },
    );
    assert.deepEqual(await databaseFingerprints(db), committed);
  }
  const first = await businessCustomer(p);
  const proof = await authenticateQuoteV3Customer(
    p,
    new Headers({ cookie: `hua-customer=${first.token}` }),
  );
  let release!: () => void, reached!: () => void;
  const resume = new Promise<void>((r) => {
    release = r;
  });
  const entered = new Promise<void>((r) => {
    reached = r;
  });
  const reading = quoteV3Transaction(p, async (req) => {
    assert.equal((await currentQuoteV3Customer(p, proof, req)).id, first.account.id);
    reached();
    await resume;
  });
  await entered;
  const logout = customerTransaction(p, (req) =>
    p.update({
      collection: "customer-sessions",
      id: first.session.id,
      req,
      data: { revokedAt: new Date().toISOString() },
    }),
  );
  try {
    await wait281();
  } finally {
    release();
  }
  await reading;
  await logout;
  await assert.rejects(
    () => quoteV3Transaction(p, (req) => currentQuoteV3Customer(p, proof, req)),
    { status: 401 },
  );

  const password = randomUUID();
  const staff = await p.create({
    collection: "staff",
    user: f.admin,
    data: {
      name: "Fictional native quote manager",
      email: `${randomUUID()}@example.invalid`,
      password,
      role: "manager",
      active: true,
      team: f.team.id,
    },
  });
  const login = await p.login({ collection: "staff", data: { email: staff.email, password } });
  const staffHeaders = new Headers({ authorization: `JWT ${login.token}` });
  const actor = await authenticateCrm(p, staffHeaders);
  await quoteV3Transaction(p, async (req) => {
    assert.equal((await currentNativeActor(p, actor, req)).id, staff.id);
    await assert.rejects(() => currentNativeActor(p, { ...actor }, req), { status: 401 });
  });
  for (const readerFirst of [false, true]) {
    const pass = randomUUID();
    const row = await p.create({
      collection: "staff",
      user: f.admin,
      data: {
        name: "Fictional waiting quote staff",
        email: `${randomUUID()}@example.invalid`,
        password: pass,
        role: "manager",
        active: true,
        team: f.team.id,
      },
    });
    const login = await p.login({
      collection: "staff",
      data: { email: row.email, password: pass },
    });
    const native = await authenticateCrm(p, new Headers({ authorization: `JWT ${login.token}` }));
    const disable = (req?: Partial<PayloadRequest>) =>
      p.update({ collection: "staff", id: row.id, user: f.admin, req, data: { active: false } });
    if (!readerFirst) {
      let release!: () => void, reached!: () => void;
      const resume = new Promise<void>((r) => {
        release = r;
      });
      const entered = new Promise<void>((r) => {
        reached = r;
      });
      const writer = businessTransaction(p, async (req) => {
        await disable(req);
        reached();
        await resume;
      });
      await entered;
      const pending = quoteV3Transaction(p, (req) => currentNativeActor(p, native, req)).then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      try {
        await wait281();
      } finally {
        release();
      }
      await writer;
      const outcome = await pending;
      assert.ok("error" in outcome);
      assert.ok([401, 403].includes((outcome.error as { status: number }).status));
    } else {
      let release!: () => void, reached!: () => void;
      const resume = new Promise<void>((r) => {
        release = r;
      });
      const entered = new Promise<void>((r) => {
        reached = r;
      });
      const pending = quoteV3Transaction(p, async (req) => {
        assert.equal((await currentNativeActor(p, native, req)).id, row.id);
        reached();
        await resume;
      });
      await entered;
      const disabling = disable();
      try {
        await wait281();
      } finally {
        release();
      }
      await pending;
      await disabling;
      await assert.rejects(
        () => quoteV3Transaction(p, (req) => currentNativeActor(p, native, req)),
        (e: unknown) => [401, 403].includes((e as { status: number }).status),
      );
    }
  }
  console.log(
    "PASS opaque native Cookie proof, copied/foreign principal denial, real logout/rebind/disable waits both orders and native staff origin",
  );
  return { customer, principal, actor, staff, password, staffHeaders };
}

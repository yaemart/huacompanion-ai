import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { businessCustomer, businessCase, businessGrant } from "./customer-business-fixture";
import { confirmQuote } from "../../src/server/business/service";
import { customerTransaction } from "../../src/server/customer/service";
import { databaseFingerprints } from "./database-fingerprints";
export async function legacyFixture(p: Payload, admin: Staff) {
  const customer = await businessCustomer(p, false),
    f = await businessCase(p, admin);
  const link = await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: customer.account.id,
      inquiry: f.inquiry.id,
      active: true,
      verifiedBy: admin.id,
      verifiedAt: new Date().toISOString(),
      verificationReason: "Fictional legacy race evidence",
      dedupe: randomUUID(),
    },
  });
  return {
    ...f,
    customer,
    link,
    input: {
      action: "confirm" as const,
      quote: f.quote.id,
      key: randomUUID(),
      expectedCustomerID: customer.account.id,
      expectedQuoteUpdatedAt: f.quote.updatedAt,
      confirmationTrack: "legacy" as const,
    },
  };
}
export async function legacyRaces(p: Payload, admin: Staff) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  for (const mode of ["link", "logout"]) {
    const f = await legacyFixture(p, admin);
    let enter!: () => void, release!: () => void, read!: () => void, resume!: () => void;
    const entered = new Promise<void>((r) => {
        enter = r;
      }),
      gate = new Promise<void>((r) => {
        release = r;
      });
    const reading = new Promise<void>((r) => {
        read = r;
      }),
      readGate = new Promise<void>((r) => {
        resume = r;
      });
    const writer = customerTransaction(p, async (req) => {
      if (mode === "link")
        await p.update({
          collection: "customer-inquiry-links",
          id: f.link.id,
          req,
          data: { active: false },
        });
      else
        await p.update({
          collection: "customer-sessions",
          id: f.customer.session.id,
          req,
          data: { revokedAt: new Date().toISOString() },
        });
      enter();
      await gate;
    });
    await entered;
    const paused = new Proxy(p, {
      get(target, key) {
        if (key !== "findByID") return Reflect.get(target, key);
        return async (args: Parameters<Payload["findByID"]>[0]) => {
          if (args.collection === "customer-sessions") {
            read();
            await readGate;
          }
          return target.findByID(args);
        };
      },
    });
    const pending = confirmQuote(paused, f.customer.identity, f.input).then(
      (value) => ({ value }),
      (error) => ({ error }),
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
        assert.ok(Date.now() < deadline, "legacy actual PostgreSQL281 waiter");
        await new Promise((r) => setTimeout(r, 10));
      }
    } finally {
      release();
    }
    await writer;
    await reading;
    const before = await databaseFingerprints(pool);
    resume();
    const result = await pending;
    assert.ok("error" in result);
    assert.equal(result.error.status, mode === "link" ? 404 : 401);
    assert.deepEqual(await databaseFingerprints(pool), before);
  }
  for (const fault of [
    "service-quotes",
    "service-cases",
    "service-events",
    "customer-access-receipts",
  ]) {
    const f = await legacyFixture(p, admin),
      before = await databaseFingerprints(pool);
    const broken = new Proxy(p, {
      get(target, key) {
        if (key !== "create" && key !== "update") return Reflect.get(target, key);
        return async (args: Parameters<Payload["create"]>[0]) => {
          if (args.collection === fault) throw Error("Fictional legacy atomic fault");
          return key === "create"
            ? target.create(args)
            : target.update(args as Parameters<Payload["update"]>[0]);
        };
      },
    });
    await assert.rejects(() => confirmQuote(broken, f.customer.identity, f.input));
    assert.deepEqual(await databaseFingerprints(pool), before);
  }
  const f = await legacyFixture(p, admin);
  const pair = await Promise.all([
    confirmQuote(p, f.customer.identity, f.input),
    confirmQuote(p, f.customer.identity, f.input),
  ]);
  assert.equal(pair.filter((x) => x.duplicate).length, 1);
  assert.equal(
    (await p.count({ collection: "service-events", where: { serviceCase: { equals: f.c.id } } }))
      .totalDocs,
    1,
  );
  const native = await businessCustomer(p);
  await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: native.account.id,
      inquiry: f.inquiry.id,
      active: true,
      verifiedBy: admin.id,
      verifiedAt: new Date().toISOString(),
      verificationReason: "Fictional residual legacy link",
      dedupe: randomUUID(),
    },
  });
  await businessGrant(p, admin, native.account.id, "service-case", f.c.id);
  await businessGrant(p, admin, native.account.id, "service-case", f.c.id, "confirm-quote");
  const before = await databaseFingerprints(pool);
  await assert.rejects(
    () => confirmQuote(p, native.identity, { ...f.input, expectedCustomerID: native.account.id }),
    { status: 404 },
  );
  assert.deepEqual(await databaseFingerprints(pool), before);
  const lost = await legacyFixture(p, admin);
  const dropped = new Proxy(p, {
    get(target, key) {
      if (key !== "db") return Reflect.get(target, key);
      return new Proxy(target.db, {
        get(db, method) {
          if (method === "commitTransaction")
            return async (id: string | number) => {
              await db.commitTransaction(id);
              throw Error("Fictional legacy committed response lost");
            };
          const value = Reflect.get(db, method);
          return typeof value === "function" ? value.bind(db) : value;
        },
      });
    },
  });
  await assert.rejects(
    () => confirmQuote(dropped, lost.customer.identity, lost.input),
    /Fictional legacy committed response lost/,
  );
  const committed = await databaseFingerprints(pool);
  const dir = mkdtempSync(join(tmpdir(), "hua-legacy-replay-"));
  try {
    const file = join(dir, "fictional.json");
    writeFileSync(file, JSON.stringify({ customer: lost.customer.identity, input: lost.input }), {
      mode: 0o600,
    });
    const output = execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/helpers/customer-confirm-replay-child.ts", file],
      {
        env: process.env,
        encoding: "utf8",
        timeout: 60000,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const line = output.split("\n").find((line) => line.startsWith("RESULT_JSON="));
    assert.ok(line);
    assert.deepEqual(JSON.parse(line.slice("RESULT_JSON=".length)), {
      case: lost.c.id,
      quote: lost.quote.id,
      duplicate: true,
    });
  } finally {
    rmSync(dir, { recursive: true });
  }
  assert.deepEqual(await databaseFingerprints(pool), committed);
  console.log(
    "PASS D3b2c legacy real committed response loss -> fresh-process original canonical replay, all-table zero writes",
  );
  console.log(
    "PASS D3b2c legacy actual wait revoke-link/logout zero writes; atomic four faults; same-key concurrency; native cannot downgrade through residual link",
  );
}

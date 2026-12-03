import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { confirmFixture } from "./customer-confirm-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { confirmAccessQuote } from "../../src/server/customer/business-confirm";
export async function confirmRecovery(p: Payload, admin: Staff) {
  const f = await confirmFixture(p, admin),
    pool = (p.db as unknown as PostgresAdapter).pool;
  const dropped = new Proxy(p, {
    get(target, key) {
      if (key !== "db") return Reflect.get(target, key);
      return new Proxy(target.db, {
        get(db, method) {
          if (method === "commitTransaction")
            return async (id: string | number) => {
              await db.commitTransaction(id);
              throw Error("Fictional committed result lost");
            };
          const value = Reflect.get(db, method);
          return typeof value === "function" ? value.bind(db) : value;
        },
      });
    },
  });
  await assert.rejects(
    () => confirmAccessQuote(dropped, f.customer.identity, f.input),
    /Fictional committed result lost/,
  );
  const before = await databaseFingerprints(pool),
    dir = mkdtempSync(join(tmpdir(), "hua-quote-replay-"));
  try {
    const file = join(dir, "fictional.json");
    writeFileSync(file, JSON.stringify({ customer: f.customer.identity, input: f.input }), {
      mode: 0o600,
    });
    const output = execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/helpers/customer-confirm-replay-child.ts", file],
      { env: process.env, encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "pipe"] },
    );
    const line = output.split("\n").find((line) => line.startsWith("RESULT_JSON="));
    assert.ok(line);
    assert.deepEqual(JSON.parse(line.slice("RESULT_JSON=".length)), {
      case: f.c.id,
      quote: f.quote.id,
      duplicate: true,
    });
  } finally {
    rmSync(dir, { recursive: true });
  }
  assert.deepEqual(await databaseFingerprints(pool), before);
  const next = await p.create({
    collection: "service-quotes",
    data: {
      serviceCase: f.c.id,
      dedupe: randomUUID(),
      revision: 2,
      status: "sent",
      title: "Fictional new quote",
      scope: "scope",
      included: "included",
      excluded: "excluded",
      terms: "terms",
      currency: "CNY",
      lines: [{ label: "Public help", quantity: 1, unitMinor: 15000 }],
      totalMinor: 15000,
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      sentAt: new Date().toISOString(),
      createdBy: admin.id,
    },
  });
  await p.update({
    collection: "service-cases",
    id: f.c.id,
    data: {
      latestQuote: next.id,
      acceptedQuote: null,
      stage: "awaiting-confirmation",
      revision: 3,
    },
  });
  const newer = await databaseFingerprints(pool);
  assert.deepEqual(await confirmAccessQuote(p, f.customer.identity, f.input), {
    case: f.c.id,
    quote: f.quote.id,
    duplicate: true,
  });
  assert.deepEqual(await databaseFingerprints(pool), newer);
  await assert.rejects(
    () =>
      confirmAccessQuote(p, f.customer.identity, {
        ...f.input,
        quote: next.id,
        expectedQuoteUpdatedAt: next.updatedAt,
      }),
    { status: 409 },
  );
  assert.equal(
    (await p.findByID({ collection: "service-quotes", id: next.id, depth: 0 })).status,
    "sent",
  );
  assert.deepEqual(
    await confirmAccessQuote(p, f.customer.identity, {
      ...f.input,
      quote: next.id,
      key: randomUUID(),
      expectedQuoteUpdatedAt: next.updatedAt,
    }),
    { case: f.c.id, quote: next.id },
  );
  assert.equal(
    (await p.count({ collection: "service-events", where: { serviceCase: { equals: f.c.id } } }))
      .totalDocs,
    2,
  );
  console.log(
    "PASS B3b recovery: real commit response loss replays in genuinely fresh process with zero writes; newer quote never inherits historical confirmation",
  );
}

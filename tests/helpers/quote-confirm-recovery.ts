import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { mock } from "node:test";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { QuoteV3CommitUnknown } from "../../src/server/business/quote-v3-transaction";
import { quoteConfirmFixture, type ConfirmUnderTest } from "./quote-confirm-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { approveSingleUnknownLifecycle } from "./quote-lifecycle-fixture";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";

export async function quoteConfirmRecovery(p: Payload, db: pg.Client, confirm: ConfirmUnderTest) {
  const f = await quoteConfirmFixture(p);
  const original = JSON.stringify(f.body);
  const adapter = p.db as unknown as PostgresAdapter;
  const transaction = adapter.drizzle.transaction.bind(adapter.drizzle);
  let committed = false;
  adapter.drizzle.transaction = (async (fn, options) => {
    if (committed && options?.accessMode === "read only")
      throw Error("independent readback unavailable");
    const result = await transaction(fn as never, options);
    if (!committed) {
      committed = true;
      throw Error("actual COMMIT acknowledgement lost");
    }
    return result;
  }) as typeof transaction;
  try {
    await assert.rejects(
      () => confirm(p, f.principal, JSON.parse(original)),
      (error: unknown) =>
        error instanceof QuoteV3CommitUnknown &&
        error.status === 503 &&
        error.outcome === "unknown",
    );
  } finally {
    adapter.drizzle.transaction = transaction;
  }
  assert.equal(committed, true);
  assert.equal((await f.row())!.status, "accepted");
  const before = await databaseFingerprints(db);
  const directory = await mkdtemp(resolve(".local/quote-confirm-recovery-"));
  const file = join(directory, "fictional.json");
  try {
    await writeFile(file, JSON.stringify({ body: original, cookie: f.headers.get("cookie") }), {
      mode: 0o600,
    });
    let stdout = "",
      stderr = "";
    const child = spawn(
      process.execPath,
      ["--import", "tsx", resolve("tests/helpers/quote-v3-confirm-replay-child.ts"), file],
      { env: process.env, stdio: ["ignore", "pipe", "pipe"] },
    );
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const timer = setTimeout(() => child.kill("SIGTERM"), 60000);
    const code = await new Promise<number | null>((done, fail) => {
      child.once("error", fail);
      child.once("close", done);
    }).finally(() => clearTimeout(timer));
    if (code !== 0) await writeFile(join(directory, "failure.log"), stdout + stderr);
    assert.equal(code, 0);
    const line = stdout.split("\n").find((line) => line.startsWith("RESULT_JSON="));
    assert.ok(line);
    const result = JSON.parse(line.slice("RESULT_JSON=".length));
    assert.notEqual(result.pid, process.pid);
    assert.deepEqual(result.result, { case: f.x.saved.case, quote: f.body.quote, duplicate: true });
    assert.deepEqual(await databaseFingerprints(db), before);
  } finally {
    await rm(file, { force: true });
  }
  console.log(
    "PASS B11 actual durable COMMIT lost plus readback failure yields unknown; distinct PID restarts SAME original Cookie/body/key with all-table zero extra writes",
  );

  const next = {
    ...f.x.f.intent,
    operationKey: randomUUID(),
    expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: f.x.saved.case }))
      .revision,
  };
  const replacement = await approveSingleUnknownLifecycle(p, f.x.f, next);
  await quoteV3Action(p, f.x.f.actor, await replacement.send());
  assert.equal((await f.row())!.status, "superseded");
  await f.x.f.retirePrice(f.x.f.price);
  await f.x.f.createPrice({ baseMinor: 22222 });
  await p.update({
    collection: "provider-capabilities",
    id: f.x.f.capability.id,
    context: { capabilityWriteToken },
    data: { accepting: "paused", revision: f.x.f.capability.revision + 1 },
  });
  await p.updateGlobal({
    slug: "public-company-settings",
    user: f.x.f.admin,
    data: { companyName: "Later company", allowQuoteCollection: false },
  });
  await p.update({
    collection: "customer-sessions",
    id: f.customer.session.id,
    data: { expiresAt: new Date(Date.parse(f.x.quote.expiresAt) + 86400000).toISOString() },
  });
  const stable = await databaseFingerprints(db);
  const find = p.db.findOne.bind(p.db);
  let queries = 0;
  p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
    if (
      [
        "provider-capabilities",
        "catalog-price-versions",
        "catalog-cost-versions",
        "service-quote-cost-snapshots",
        "service-quote-catalog-links",
        "service-quote-v3-review-proofs",
      ].includes(args.collection)
    ) {
      queries++;
      throw Error("replay must not rerun current eligibility");
    }
    return find(args);
  }) as typeof find;
  try {
    mock.timers.enable({ apis: ["Date"], now: Date.parse(f.x.quote.expiresAt) + 1000 });
    assert.deepEqual(await confirm(p, f.principal, JSON.parse(original)), {
      case: f.x.saved.case,
      quote: f.body.quote,
      duplicate: true,
    });
    assert.equal(queries, 0);
  } finally {
    p.db.findOne = find;
    mock.timers.reset();
  }
  assert.deepEqual(await databaseFingerprints(db), stable);
  console.log(
    "PASS B11 authorized original key after new latest/supersession/price A retirement+B/capability pause/company change/expiry replays history, zero eligibility reads or writes",
  );
}

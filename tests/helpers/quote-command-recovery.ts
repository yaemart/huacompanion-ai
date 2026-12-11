import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import type pg from "pg";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { QuoteV3CommitUnknown } from "../../src/server/business/quote-v3-transaction";
import { databaseFingerprints } from "./database-fingerprints";
import type { quoteCommandChecks } from "./quote-command-checks";
import type { quoteV3Action } from "../../src/server/business/quote-v3-service";

export async function quoteCommandRecovery(
  x: Awaited<ReturnType<typeof quoteCommandChecks>>,
  db: pg.Client,
  action: typeof quoteV3Action,
) {
  const { f } = x;
  const p = f.p;
  const body = await x.freshBody();
  body.quote.lines[0].priceID = x.replacement.id;
  body.quote.expiresAt = new Date(Date.now() + 60000).toISOString();
  body.quote.lines[0].serviceWindow.startsAt = new Date(Date.now() + 60000).toISOString();
  body.quote.lines[0].serviceWindow.endsAt = new Date(Date.now() + 3600000).toISOString();
  const originalBody = JSON.stringify(body);
  const adapter = p.db as unknown as PostgresAdapter;
  const transaction = adapter.drizzle.transaction.bind(adapter.drizzle);
  let committed = false;
  adapter.drizzle.transaction = (async (fn, options) => {
    if (committed && options?.accessMode === "read only")
      throw Error("fixture independent readback unavailable");
    const result = await transaction(fn as never, options);
    if (!committed) {
      committed = true;
      throw Error("fixture actual COMMIT response lost");
    }
    return result;
  }) as typeof transaction;
  try {
    await assert.rejects(
      () => action(p, f.actor, JSON.parse(originalBody)),
      (e: unknown) =>
        e instanceof QuoteV3CommitUnknown && e.outcome === "unknown" && e.status === 503,
    );
  } finally {
    adapter.drizzle.transaction = transaction;
  }
  assert.equal(committed, true);
  const anchor = (
    await db.query(
      `SELECT q.id,q.contract_fingerprint hash,r.record->'result' result
    FROM service_quote_v3_receipts r JOIN service_quotes q ON q.id=r.quote_id WHERE r.operation_key=$1`,
      [body.operationKey],
    )
  ).rows;
  assert.equal(anchor.length, 1, "unknown outcome actually persisted exactly one complete quote");
  const counts = async () =>
    (
      await db.query(`SELECT
    (SELECT count(*)::int FROM service_quotes) quotes,
    (SELECT count(*)::int FROM service_events) events,
    (SELECT count(*)::int FROM service_quote_catalog_links) links,
    (SELECT count(*)::int FROM service_quote_cost_snapshots) costs,
    (SELECT count(*)::int FROM service_quote_v3_receipts) receipts`)
    ).rows;
  const before = await counts();
  const directory = await mkdtemp(resolve(".local/quote-command-recovery-"));
  const file = join(directory, "fictional.json");
  try {
    await writeFile(
      file,
      JSON.stringify({ body: originalBody, email: f.operator.email, password: f.password }),
      { mode: 0o600 },
    );
    let stdout = "",
      stderr = "";
    const child = spawn(
      process.execPath,
      ["--import", "tsx", resolve("tests/helpers/quote-command-replay-child.ts"), file],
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
    assert.equal(code, 0, "fresh process must recover with original caller body/key");
    const line = stdout.split("\n").find((s) => s.startsWith("RESULT_JSON="));
    assert.ok(line);
    const replay = JSON.parse(line.slice("RESULT_JSON=".length));
    assert.notEqual(replay.pid, process.pid);
    assert.deepEqual(replay.result, { ...anchor[0].result, duplicate: true });
    assert.deepEqual(await counts(), before);
    assert.equal(
      (
        await db.query("SELECT contract_fingerprint hash FROM service_quotes WHERE id=$1", [
          replay.result.quote,
        ])
      ).rows[0].hash,
      anchor[0].hash,
    );
    const native = await f.refresh(f.operator);
    const RealDate = Date;
    const future = Date.now() + 120000;
    globalThis.Date = new Proxy(RealDate, {
      construct(target, args) {
        return Reflect.construct(target, args.length ? args : [future]);
      },
      get(target, key) {
        return key === "now" ? () => future : Reflect.get(target, key);
      },
    });
    try {
      assert.deepEqual(await action(p, native, JSON.parse(originalBody)), replay.result);
      const stable = await databaseFingerprints(db);
      await assert.rejects(() => action(p, native, { ...body, operationKey: randomUUID() }), {
        status: 400,
      });
      assert.deepEqual(await databaseFingerprints(db), stable);
    } finally {
      globalThis.Date = RealDate;
    }
  } finally {
    await rm(file, { force: true });
  }
  console.log(
    "PASS B07 actual committed response-loss unknown -> fresh native process original caller body/key same ID/hash with zero new business rows; expired original replay vs new-key refusal",
  );
}

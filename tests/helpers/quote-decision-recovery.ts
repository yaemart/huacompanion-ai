import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import type { Payload } from "payload";
import type pg from "pg";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { QuoteV3CommitUnknown } from "../../src/server/business/quote-v3-transaction";
import { quoteDecisionFixture } from "./quote-decision-fixture";

export async function quoteDecisionRecovery(p: Payload, db: pg.Client) {
  const x = await quoteDecisionFixture(p, true);
  const originalBody = JSON.stringify(await x.decision());
  const adapter = p.db as unknown as PostgresAdapter;
  const transaction = adapter.drizzle.transaction.bind(adapter.drizzle);
  let committed = false;
  adapter.drizzle.transaction = (async (fn, options) => {
    if (committed && options?.accessMode === "read only")
      throw Error("fixture unavailable independent readback");
    const value = await transaction(fn as never, options);
    if (!committed) {
      committed = true;
      throw Error("fixture lost actual COMMIT response");
    }
    return value;
  }) as typeof transaction;
  try {
    await assert.rejects(
      () => quoteV3Action(p, x.manager, JSON.parse(originalBody)),
      (e: unknown) =>
        e instanceof QuoteV3CommitUnknown && e.outcome === "unknown" && e.status === 503,
    );
  } finally {
    adapter.drizzle.transaction = transaction;
  }
  assert.equal(committed, true);
  assert.equal((await x.row())!.reviewStatus, "approved");
  const anchor = (
    await db.query(
      "SELECT record->'result' result FROM service_quote_v3_receipts WHERE operation_key=$1",
      [JSON.parse(originalBody).operationKey],
    )
  ).rows;
  assert.equal(anchor.length, 1);
  const count = async () =>
    (
      await db.query(`SELECT
    (SELECT count(*)::int FROM service_quotes) quotes,(SELECT count(*)::int FROM service_events) events,
    (SELECT count(*)::int FROM service_quote_v3_receipts) receipts,
    (SELECT count(*)::int FROM service_quote_catalog_links) links,
    (SELECT count(*)::int FROM service_quote_cost_snapshots) costs,
    (SELECT count(*)::int FROM service_quote_v3_review_proofs) proofs`)
    ).rows;
  const before = await count();
  const directory = await mkdtemp(resolve(".local/quote-decision-recovery-"));
  const file = join(directory, "fictional.json");
  try {
    await writeFile(
      file,
      JSON.stringify({ body: originalBody, email: x.f.manager.email, password: x.f.password }),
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
    assert.equal(code, 0);
    const line = stdout.split("\n").find((s) => s.startsWith("RESULT_JSON="));
    assert.ok(line);
    const result = JSON.parse(line.slice("RESULT_JSON=".length));
    assert.notEqual(result.pid, process.pid);
    assert.deepEqual(result.result, { ...anchor[0].result, duplicate: true });
    assert.deepEqual(await count(), before);
    await x.f.retirePrice(x.f.price);
    await x.f.createPrice({ baseMinor: 22222 });
    const current = await x.f.refresh(x.f.manager);
    const retired = await count();
    assert.deepEqual(await quoteV3Action(p, current, JSON.parse(originalBody)), result.result);
    assert.deepEqual(await count(), retired);
    assert.equal((await x.row())!.contractFingerprint, x.quote.contractFingerprint);
  } finally {
    await rm(file, { force: true });
  }
  console.log(
    "PASS B08b actual committed approval unknown -> new native process original body/key, no new quote/event/proof, original result after normal price retirement",
  );
}

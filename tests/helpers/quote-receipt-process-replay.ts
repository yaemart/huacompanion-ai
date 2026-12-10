import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import type pg from "pg";
import type { quotePrivateFixture } from "./quote-private-fixture";
import type { quoteCoreAuth } from "./quote-core-auth";

export async function quoteReceiptProcessReplay(
  f: Awaited<ReturnType<typeof quotePrivateFixture>>,
  db: pg.Client,
  a: Awaited<ReturnType<typeof quoteCoreAuth>>,
  first: { body: string; result: unknown },
) {
  const directory = await mkdtemp(resolve(".local/quote-receipt-process-"));
  const file = join(directory, "fictional.json");
  const count = async () =>
    (
      await db.query(`SELECT
        (SELECT count(*)::int FROM service_quotes) quotes,
        (SELECT count(*)::int FROM service_events) events,
        (SELECT count(*)::int FROM service_quote_v3_receipts) receipts`)
    ).rows[0];
  const before = await count();
  try {
    await writeFile(
      file,
      JSON.stringify({ email: a.staff.email, password: a.password, body: first.body }),
      { mode: 0o600 },
    );
    let stdout = "";
    let stderr = "";
    const child = spawn(
      process.execPath,
      ["--import", "tsx", resolve("tests/helpers/quote-receipt-replay-child.ts"), file],
      { cwd: process.cwd(), env: process.env, stdio: ["ignore", "pipe", "pipe"] },
    );
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    const timer = setTimeout(() => child.kill("SIGTERM"), 60000);
    const code = await new Promise<number | null>((done, fail) => {
      child.once("error", fail);
      child.once("close", done);
    }).finally(() => clearTimeout(timer));
    if (code !== 0) await writeFile(join(directory, "failure.log"), stdout + stderr);
    assert.equal(code, 0, "fresh-process receipt replay must succeed");
    const line = stdout.split("\n").find((entry) => entry.startsWith("RESULT_JSON="));
    assert.ok(line, "child must return its independently read result");
    const replay = JSON.parse(line.slice("RESULT_JSON=".length));
    assert.notEqual(replay.pid, process.pid);
    assert.deepEqual(replay.result, first.result);
    assert.deepEqual(await count(), before, "fresh process must not create another business row");
    assert.equal(f.f.c.id, JSON.parse(first.body).caseID);
    console.log(
      "PASS B05b fresh native process recovers original signed key with zero new business rows",
    );
  } finally {
    await rm(file, { force: true });
  }
}

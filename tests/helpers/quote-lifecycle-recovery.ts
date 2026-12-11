import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import type { Payload } from "payload";
import type pg from "pg";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { QuoteV3CommitUnknown } from "../../src/server/business/quote-v3-transaction";
import { catalogVersionCommand } from "../../src/server/catalog/pricing";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteLifecycleRecovery(p: Payload, db: pg.Client) {
  for (const operation of ["send", "withdraw", "stage"] as const) {
    const x = await quoteLifecycleFixture(p, operation === "send");
    const originalBody = JSON.stringify(
      operation === "send"
        ? await x.send()
        : operation === "withdraw"
          ? await x.withdraw()
          : await x.stage(),
    );
    const adapter = p.db as unknown as PostgresAdapter;
    const transaction = adapter.drizzle.transaction.bind(adapter.drizzle);
    let committed = false;
    adapter.drizzle.transaction = (async (fn, options) => {
      if (committed && options?.accessMode === "read only")
        throw Error("fixture unavailable independent readback");
      const value = await transaction(fn as never, options);
      if (!committed) {
        committed = true;
        throw Error("fixture actual COMMIT response lost");
      }
      return value;
    }) as typeof transaction;
    try {
      await assert.rejects(
        () => quoteV3Action(p, x.f.actor, JSON.parse(originalBody)),
        (error: unknown) =>
          error instanceof QuoteV3CommitUnknown &&
          error.outcome === "unknown" &&
          error.status === 503,
      );
    } finally {
      adapter.drizzle.transaction = transaction;
    }
    assert.equal(committed, true);
    assert.equal(
      (await x.row())!.status,
      operation === "send" ? "sent" : operation === "withdraw" ? "withdrawn" : "draft",
    );
    const anchors = (
      await db.query(
        "SELECT record->'result' result FROM service_quote_v3_receipts WHERE operation_key=$1",
        [JSON.parse(originalBody).operationKey],
      )
    ).rows;
    assert.equal(anchors.length, 1);
    const business = async () =>
      (await databaseFingerprints(db)).filter((row) => /^service_|^workflow_/.test(row.table));
    const before = await business();
    const directory = await mkdtemp(resolve(".local/quote-lifecycle-recovery-"));
    const file = join(directory, "fictional.json");
    try {
      await writeFile(
        file,
        JSON.stringify({ body: originalBody, email: x.f.operator.email, password: x.f.password }),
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
      const line = stdout.split("\n").find((value) => value.startsWith("RESULT_JSON="));
      assert.ok(line);
      const result = JSON.parse(line.slice("RESULT_JSON=".length));
      assert.notEqual(result.pid, process.pid);
      assert.deepEqual(result.result, { ...anchors[0].result, duplicate: true });
      assert.deepEqual(await business(), before);
      if (operation === "send") {
        await catalogVersionCommand(p, x.manager, {
          expectedActorID: x.f.manager.id,
          teamID: x.f.team.id,
          command: {
            kind: "price",
            action: "retire",
            operationKey: randomUUID(),
            target: x.f.price.id,
            expectedRevision: x.f.price.revision,
            reason: "Explicit normal retirement after sent",
          },
        });
        await x.f.createPrice({ baseMinor: 22222 });
        const current = await x.f.refresh(x.f.operator);
        const retired = await business();
        assert.deepEqual(await quoteV3Action(p, current, JSON.parse(originalBody)), result.result);
        assert.deepEqual(await business(), retired);
      }
      assert.equal((await x.row())!.contractFingerprint, x.quote.contractFingerprint);
    } finally {
      await rm(file, { force: true });
    }
    console.log(
      "PASS B09 actual committed " +
        operation +
        " unknown -> new native process original body/key; zero extra business/queue rows" +
        (operation === "send" ? "; original result after retirement+B" : ""),
    );
  }
}

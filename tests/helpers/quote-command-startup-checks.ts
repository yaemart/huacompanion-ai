import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Payload } from "payload";
import type pg from "pg";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteCommandStartupChecks(
  p: Payload,
  db: pg.Client,
  entries = [
    "tests/integration/quote-snapshot-commands.ts",
    "tests/helpers/quote-command-replay-child.ts",
  ],
) {
  const password = randomUUID();
  const staff = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional startup only",
      email: `${randomUUID()}@example.invalid`,
      password,
      role: "admin",
      active: true,
    },
  });
  const directory = await mkdtemp(resolve(".local/quote-command-startup-"));
  const file = join(directory, "fictional.json");
  const failures: string[] = [];
  try {
    await writeFile(file, JSON.stringify({ email: staff.email, password, body: "{}" }), {
      mode: 0o600,
    });
    for (const entry of entries) {
      for (const kind of ["purpose", "actual-owner"] as const) {
        const before = await databaseFingerprints(db);
        const wrong = randomUUID().replaceAll("-", "");
        const env = {
          ...process.env,
          HUA_QUOTE_COMMAND_STARTUP_PROBE: "true",
          ...(kind === "purpose"
            ? { HUA_QUOTE_SNAPSHOT_ACCEPTANCE: "false" }
            : {
                HUA_QUOTE_SNAPSHOT_RUN_ID: wrong,
                HUA_CRM_RESTORE_RUN_ID: wrong,
              }),
        };
        let output = "";
        const child = spawn(process.execPath, ["--import", "tsx", resolve(entry), file], {
          env,
          stdio: ["ignore", "pipe", "pipe"],
        });
        for (const stream of [child.stdout, child.stderr])
          stream.on("data", (chunk: Buffer) => {
            output += chunk.toString();
          });
        const timer = setTimeout(() => child.kill("SIGTERM"), 60000);
        const code = await new Promise<number | null>((done, fail) => {
          child.once("error", fail);
          child.once("close", done);
        }).finally(() => clearTimeout(timer));
        if (code === 0) failures.push(`${entry}/${kind} unexpectedly succeeded`);
        try {
          assert.deepEqual(await databaseFingerprints(db), before);
        } catch {
          failures.push(`${entry}/${kind} mutated rows before startup ownership verification`);
        }
        await writeFile(
          join(directory, entry.includes("replay") ? `child-${kind}.log` : `main-${kind}.log`),
          output,
        );
      }
    }
    assert.deepEqual(
      failures,
      [],
      "quote entry points must reject before Payload/config, fixtures and login",
    );
  } finally {
    await rm(file, { force: true });
  }
  console.log(
    "PASS quote startup entries: wrong purpose and matching claimed markers/wrong actual DB owner reject with zero row/session side effects",
  );
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql, type PostgresAdapter } from "@payloadcms/db-postgres";
import type { PayloadRequest } from "payload";
import type pg from "pg";
import { quoteCatalogOptions } from "../../src/server/business/quote-v3-catalog";
import { businessTransaction } from "../../src/server/business/service";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import { executeSQL } from "../../src/server/db-types";
import { databaseFingerprints } from "./database-fingerprints";
import type { quoteOptionsFixture } from "./quote-options-fixture";

function barrier() {
  let release!: () => void;
  const promise = new Promise<void>((r) => {
    release = r;
  });
  return { promise, release };
}
const outcome = <T>(promise: Promise<T>) =>
  promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
export async function quoteOptionsRaces(
  f: Awaited<ReturnType<typeof quoteOptionsFixture>>,
  db: pg.Client,
) {
  const p = f.p;
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const pid = async (req: Partial<PayloadRequest>) =>
    (await executeSQL(p, (await req.transactionID)!, sql`SELECT pg_backend_pid() pid`)).rows[0]
      .pid as number;
  async function blocked(key: number, blocker: number) {
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      const rows = (
        await pool.query(
          `SELECT pid FROM pg_locks WHERE locktype='advisory' AND objid=$1 AND NOT granted
          AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
          AND $2=ANY(pg_blocking_pids(pid))`,
          [key, blocker],
        )
      ).rows;
      if (rows.length) return;
    }
    assert.fail(`expected actual PG ${key} wait blocked by ${blocker}`);
  }
  for (const kind of ["authority", "capability"] as const) {
    for (const readerFirst of [false, true]) {
      const entered = barrier();
      const resume = barrier();
      let blocker = 0;
      let paused = false;
      const find = p.find.bind(p);
      const update = p.update.bind(p);
      const current = await p.findByID({
        collection: "provider-capabilities",
        id: f.capability.id,
        depth: 0,
      });
      const read = () => quoteCatalogOptions(p, f.actors.get(f.operator.id)!, f.query);
      const disable = (req?: Partial<PayloadRequest>) =>
        p.update({
          collection: "staff",
          id: f.operator.id,
          user: f.admin,
          req,
          data: { active: false },
        });
      const pause = () =>
        providerCapabilityCommand(p, f.actors.get(f.manager.id)!, {
          action: "pause",
          operationKey: randomUUID(),
          expectedActorID: f.manager.id,
          teamID: f.team.id,
          expectedRevision: current.revision,
          id: current.id,
          reason: "Fictional actual concurrency pause",
        });
      let reading: ReturnType<typeof outcome<Awaited<ReturnType<typeof read>>>>;
      let writing: Promise<unknown>;
      if (readerFirst) {
        p.find = (async (args: Parameters<typeof find>[0]) => {
          if (!paused && args.collection === "catalog-price-versions") {
            paused = true;
            blocker = await pid(args.req!);
            entered.release();
            await resume.promise;
          }
          return find(args);
        }) as typeof find;
        reading = outcome(read());
        await entered.promise;
        writing = outcome<unknown>(kind === "authority" ? disable() : pause());
      } else {
        if (kind === "capability")
          p.update = (async (args: Parameters<typeof update>[0]) => {
            const result = await update(args);
            if (!paused && args.collection === "provider-capabilities") {
              paused = true;
              blocker = await pid(args.req!);
              entered.release();
              await resume.promise;
            }
            return result;
          }) as typeof update;
        writing = outcome<unknown>(
          kind === "authority"
            ? businessTransaction(p, async (req) => {
                await disable(req);
                blocker = await pid(req);
                entered.release();
                await resume.promise;
              })
            : pause(),
        );
        await entered.promise;
        reading = outcome(read());
      }
      try {
        await blocked(kind === "authority" ? 726281 : 726271, blocker);
      } finally {
        resume.release();
        await writing;
        await reading;
        p.find = find;
        p.update = update;
      }
      const written = await writing;
      if (written && typeof written === "object" && "error" in written) throw written.error;
      const result = await reading;
      if (readerFirst) {
        assert.ok("value" in result);
        assert.ok(result.value.capabilities.some((c) => c.id === f.capability.id));
      } else if (kind === "authority") {
        assert.ok("error" in result);
        assert.ok([401, 403].includes((result.error as { status: number }).status));
      } else {
        assert.ok("value" in result);
        assert.equal(
          result.value.capabilities.some((c) => c.id === f.capability.id),
          false,
        );
        assert.ok(result.value.capabilities.some((c) => c.id === f.alternative.id));
      }
      const committed = await databaseFingerprints(db);
      if (kind === "authority")
        await assert.rejects(read, (e: unknown) =>
          [401, 403].includes((e as { status: number }).status),
        );
      else
        assert.equal(
          (await read()).capabilities.some((c) => c.id === f.capability.id),
          false,
        );
      assert.deepEqual(await databaseFingerprints(db), committed);
      if (kind === "authority") {
        await p.update({
          collection: "staff",
          id: f.operator.id,
          user: f.admin,
          data: { active: true },
        });
        await f.refresh(f.operator);
      } else {
        const row = await p.findByID({
          collection: "provider-capabilities",
          id: f.capability.id,
          depth: 0,
        });
        await p.update({
          collection: "provider-capabilities",
          id: row.id,
          context: { capabilityWriteToken },
          data: { accepting: "open", revision: row.revision + 1 },
        });
      }
    }
  }
  console.log(
    "PASS B06a actual dual-connection native revocation/capability pause, writer-first and shared-reader-first with observed PG blockers",
  );
}

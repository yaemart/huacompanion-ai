import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql, type PostgresAdapter } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import type pg from "pg";
import { businessAction } from "../../src/server/business/service";
import { executeSQL } from "../../src/server/db-types";
import { quoteCommandFixture } from "./quote-command-fixture";
import type { quoteV3Action } from "../../src/server/business/quote-v3-service";

function barrier() {
  let release!: () => void;
  const promise = new Promise<void>((r) => {
    release = r;
  });
  return { promise, release };
}
const outcome = <T>(p: Promise<T>) =>
  p.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
export async function quoteCommandRaces(p: Payload, db: pg.Client, action: typeof quoteV3Action) {
  const f = await quoteCommandFixture(p);
  const pool = (p.db as unknown as PostgresAdapter).pool;
  for (const newFirst of [false, true]) {
    const c = newFirst ? f.own.c : f.neighbor.c;
    const native = f.actors.get(f.manager.id)!;
    const body = {
      ...structuredClone(f.intent),
      expectedActorID: f.manager.id,
      caseID: c.id,
      expectedCaseRevision: c.revision,
      operationKey: randomUUID(),
    };
    const legacy = {
      action: "summary",
      id: c.id,
      revision: c.revision,
      key: randomUUID(),
      customerSummary: "Fictional race",
    };
    const entered = barrier(),
      resume = barrier();
    const create = p.db.create.bind(p.db),
      update = p.update.bind(p);
    let blocker = 0,
      paused = false;
    const stop = async (req: Partial<PayloadRequest>) => {
      blocker = (await executeSQL(p, (await req.transactionID)!, sql`SELECT pg_backend_pid() pid`))
        .rows[0].pid as number;
      entered.release();
      await resume.promise;
    };
    if (newFirst)
      p.db.create = (async (args: Parameters<typeof create>[0]) => {
        const row = await create(args);
        if (!paused && args.collection === "service-quotes" && args.data.lineFormat === 3) {
          paused = true;
          await stop(args.req!);
        }
        return row;
      }) as typeof create;
    else
      p.update = (async (args: Parameters<typeof update>[0]) => {
        const row = await update(args);
        if (!paused && args.collection === "service-cases" && args.id === c.id) {
          paused = true;
          await stop(args.req!);
        }
        return row;
      }) as typeof update;
    const first = outcome(
      newFirst ? action(p, native, body) : businessAction(p, f.manager, legacy),
    );
    let second: ReturnType<typeof outcome<unknown>> | undefined;
    const timer = setTimeout(entered.release, 10000);
    try {
      await Promise.race([
        entered.promise,
        first.then((r) => {
          if ("error" in r) throw r.error;
          assert.fail("first writer finished before the test barrier");
        }),
      ]);
      assert.ok(blocker, "first writer must reach its bounded barrier");
      second = outcome(newFirst ? businessAction(p, f.manager, legacy) : action(p, native, body));
      const deadline = Date.now() + 6000;
      let observed = false;
      while (Date.now() < deadline) {
        const wait = await pool.query(
          `SELECT pid FROM pg_locks WHERE locktype='advisory'
          AND classid=0 AND objid=726281 AND NOT granted AND $1=ANY(pg_blocking_pids(pid))`,
          [blocker],
        );
        if (wait.rows.length) {
          observed = true;
          break;
        }
      }
      assert.equal(observed, true, "second writer must actually wait on the first writer's 281");
    } finally {
      clearTimeout(timer);
      resume.release();
      await first;
      if (second) await second;
      p.db.create = create;
      p.update = update;
    }
    const a = await first,
      b = await second!;
    if ("error" in a) throw a.error;
    assert.ok("error" in b);
    assert.equal((b.error as { status: number }).status, 409);
    if (newFirst) assert.match((b.error as Error).message, /格式3/);
    const current = await p.findByID({ collection: "service-cases", id: c.id });
    assert.equal(current.revision, c.revision + 1, "only the winner advances case revision");
    const rows = (
      await db.query(
        "SELECT count(*)::int n FROM service_quotes WHERE service_case_id=$1 AND line_format=3",
        [c.id],
      )
    ).rows[0].n;
    assert.equal(rows, newFirst ? 1 : 0);
  }
  console.log(
    "PASS B07 actual PG281 blocking: old-first invalidates expected case revision, new-first seals legacy writer; both orders finish without deadlock",
  );
}

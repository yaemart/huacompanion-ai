import assert from "node:assert/strict";
import { sql, type PostgresAdapter } from "@payloadcms/db-postgres";
import { randomUUID } from "node:crypto";
import type { Payload, PayloadRequest } from "payload";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { executeSQL } from "../../src/server/db-types";
import { quoteSubmissionFixture } from "./quote-submission-fixture";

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
export async function quoteSubmissionRaces(p: Payload) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  for (const submitFirst of [false, true]) {
    const x = await quoteSubmissionFixture(p);
    const f = x.f;
    const body = await x.command();
    const entered = barrier(),
      resume = barrier();
    let blocker = 0,
      paused = false;
    const stop = async (req: Partial<PayloadRequest>) => {
      blocker = (await executeSQL(p, (await req.transactionID)!, sql`SELECT pg_backend_pid() pid`))
        .rows[0].pid as number;
      entered.release();
      await resume.promise;
    };
    const update = p.update.bind(p),
      rawUpdate = p.db.updateOne.bind(p.db);
    if (submitFirst)
      p.db.updateOne = (async (args: Parameters<typeof rawUpdate>[0]) => {
        const row = await rawUpdate(args);
        if (!paused && args.collection === "service-quotes") {
          paused = true;
          await stop(args.req!);
        }
        return row;
      }) as typeof rawUpdate;
    else
      p.update = (async (args: Parameters<typeof update>[0]) => {
        const row = await update(args);
        if (!paused && args.collection === "provider-capabilities") {
          paused = true;
          await stop(args.req!);
        }
        return row;
      }) as typeof update;
    const submit = () => quoteV3Action(p, f.actor, body);
    const pause = () =>
      providerCapabilityCommand(p, f.actors.get(f.manager.id)!, {
        action: "pause",
        operationKey: randomUUID(),
        expectedActorID: f.manager.id,
        teamID: f.team.id,
        expectedRevision: f.capability.revision,
        id: f.capability.id,
        reason: "Fictional actual queue pause",
      });
    const first = outcome<unknown>(submitFirst ? submit() : pause());
    let second: ReturnType<typeof outcome<unknown>> | undefined;
    const timer = setTimeout(entered.release, 10000);
    try {
      await Promise.race([
        entered.promise,
        first.then((r) => {
          if ("error" in r) throw r.error;
          assert.fail("first operation ended before its bounded barrier");
        }),
      ]);
      assert.ok(blocker);
      second = outcome<unknown>(submitFirst ? pause() : submit());
      const deadline = Date.now() + 6000;
      let observed = false;
      while (Date.now() < deadline) {
        const rows = (
          await pool.query(
            `SELECT pid FROM pg_locks WHERE locktype='advisory'
          AND classid=0 AND objid=726271 AND NOT granted AND $1=ANY(pg_blocking_pids(pid))`,
            [blocker],
          )
        ).rows;
        if (rows.length) {
          observed = true;
          break;
        }
      }
      assert.equal(observed, true, "must observe the actual271 waiter and blocker");
    } finally {
      clearTimeout(timer);
      resume.release();
      await first;
      if (second) await second;
      p.update = update;
      p.db.updateOne = rawUpdate;
    }
    const a = await first,
      b = await second!;
    if ("error" in a) throw a.error;
    if (submitFirst) {
      if ("error" in b) throw b.error;
    } else {
      assert.ok("error" in b);
      assert.equal((b.error as { status: number }).status, 409);
    }
    assert.equal((await x.row())!.reviewStatus ?? null, submitFirst ? "pending" : null);
    assert.equal(
      (await p.findByID({ collection: "service-cases", id: body.caseID })).revision,
      body.expectedCaseRevision + (submitFirst ? 1 : 0),
    );
  }
  console.log(
    "PASS B08a actual271 dual-connection pause-first409 and submission-first durable pending, no deadlock or stale fresh write",
  );
}

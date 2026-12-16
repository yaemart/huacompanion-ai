import assert from "node:assert/strict";
import { sql, type PostgresAdapter } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import { executeSQL } from "../../src/server/db-types";

export const lifecycleOutcome = <T>(promise: Promise<T>) =>
  promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
function barrier() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
export async function observeLifecycleRace(
  p: Payload,
  lock: number | "transactionid",
  install: (stop: (req: Partial<PayloadRequest>) => Promise<void>) => () => void,
  first: () => Promise<unknown>,
  second: () => Promise<unknown>,
) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const entered = barrier(),
    resume = barrier();
  let blocker = 0;
  const restore = install(async (req) => {
    blocker = (await executeSQL(p, (await req.transactionID)!, sql`SELECT pg_backend_pid() pid`))
      .rows[0].pid as number;
    entered.release();
    await resume.promise;
  });
  const a = lifecycleOutcome(first());
  let b: ReturnType<typeof lifecycleOutcome<unknown>> | undefined;
  const timer = setTimeout(entered.release, 10000);
  try {
    await Promise.race([
      entered.promise,
      a.then((result) => {
        if ("error" in result) throw result.error;
        assert.fail("first operation ended before bounded barrier");
      }),
    ]);
    assert.ok(blocker, "actual transaction PID must be captured");
    b = lifecycleOutcome(second());
    const deadline = Date.now() + 6000;
    let observed = false;
    while (Date.now() < deadline) {
      const result =
        lock === "transactionid"
          ? await pool.query(
              `SELECT pid FROM pg_locks WHERE locktype='transactionid' AND NOT granted
          AND $1=ANY(pg_blocking_pids(pid))`,
              [blocker],
            )
          : await pool.query(
              `SELECT pid FROM pg_locks WHERE locktype='advisory' AND classid=0 AND objsubid=1
        AND objid=$1 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
        AND $2=ANY(pg_blocking_pids(pid))`,
              [lock, blocker],
            );
      if (result.rows.length) {
        observed = true;
        break;
      }
    }
    assert.equal(observed, true, "must observe actual PG waiter/blocker for lock " + lock);
  } finally {
    clearTimeout(timer);
    resume.release();
    await a;
    if (b) await b;
    restore();
  }
  assert.ok(b);
  return [await a, await b] as const;
}

import assert from "node:assert/strict";
import type pg from "pg";
import { transactionSession } from "../../src/server/db-types";
import type { QuoteV3CreateIntent } from "../../src/lib/quote-v3-types";
import type { AssemblyFixture, AssemblyResolve } from "./quote-assembly-fixture";

const outcome = (p: Promise<unknown>) =>
  p.then(
    (value) => ({ value }),
    (error) => ({ error }),
  );
function barrier() {
  let release!: () => void;
  const promise = new Promise<void>((r) => {
    release = r;
  });
  return { promise, release };
}
export async function quoteAssemblyTemplateRaces(
  f: AssemblyFixture,
  base: QuoteV3CreateIntent,
  resolve: AssemblyResolve,
  db: pg.Client,
) {
  const templates = [
    {
      category: "arrival" as const,
      enabled: true,
      included: base.quote.included,
      excluded: base.quote.excluded,
      terms: base.quote.terms,
    },
  ];
  async function blocked(pid: number) {
    const until = Date.now() + 6000;
    while (Date.now() < until) {
      const result = await db.query(
        "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=726286 AND NOT granted AND $1=ANY(pg_blocking_pids(pid))",
        [pid],
      );
      if (result.rowCount) return;
    }
    assert.fail("expected actual template286 waiter with original transaction as blocker");
  }
  for (const readerFirst of [false, true]) {
    const current = await f.p.updateGlobal({
      slug: "quote-template-settings",
      user: f.admin,
      data: { templates },
    });
    const body = structuredClone(base);
    body.quote.termsSource = {
      kind: "template",
      templateKey: "arrival",
      sourceUpdatedAt: current.updatedAt!,
    };
    const update = (req?: { transactionID: string | number }) =>
      f.p.updateGlobal({
        slug: "quote-template-settings",
        user: f.admin,
        req,
        data: { templates: templates.map((t) => ({ ...t, enabled: false })) },
      });
    if (!readerFirst) {
      const id = await f.p.db.beginTransaction();
      assert.ok(id);
      try {
        await update({ transactionID: id });
        const pid = Number(
          (await transactionSession(f.p, id).db.execute("SELECT pg_backend_pid() pid")).rows[0].pid,
        );
        const reading = outcome(resolve(body));
        try {
          await blocked(pid);
        } finally {
          await f.p.db.commitTransaction(id);
        }
        const result = await reading;
        assert.ok("error" in result);
        assert.equal((result.error as { status: number }).status, 409);
      } finally {
        await f.p.db.rollbackTransaction(id);
      }
    } else {
      const entered = barrier(),
        resume = barrier();
      const find = f.p.findGlobal.bind(f.p);
      let pid = 0;
      f.p.findGlobal = (async (args: Parameters<typeof find>[0]) => {
        const result = await find(args);
        if (args.slug === "quote-template-settings") {
          pid = Number(
            (
              await transactionSession(f.p, (await args.req!.transactionID)!).db.execute(
                "SELECT pg_backend_pid() pid",
              )
            ).rows[0].pid,
          );
          entered.release();
          await resume.promise;
        }
        return result;
      }) as typeof find;
      const reading = outcome(resolve(body));
      try {
        await Promise.race([
          entered.promise,
          reading.then(() => assert.fail("assembly ended before template read barrier")),
        ]);
        const writing = outcome(update());
        try {
          await blocked(pid);
        } finally {
          resume.release();
        }
        const read = await reading,
          write = await writing;
        if ("error" in read) throw read.error;
        if ("error" in write) throw write.error;
      } finally {
        resume.release();
        await reading;
        f.p.findGlobal = find;
      }
    }
    await assert.rejects(() => resolve(body), { status: 409 });
  }
  console.log(
    "PASS B06b review actual template286 shared-lock/update ordering both directions and current-source rejection",
  );
}

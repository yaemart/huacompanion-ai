import assert from "node:assert/strict";
import pg from "pg";
import type { quotePrivateFixture } from "./quote-private-fixture";
import type { quoteEvidenceFixture } from "./quote-evidence-fixture";
import { insertQuoteV3Evidence } from "../../src/server/business/quote-v3-evidence-storage";
import { quoteV3StorageSession } from "../../src/cms/business/quote-v3-trusted";
import { databaseFingerprints } from "./database-fingerprints";
import { executeSQL } from "../../src/server/db-types";
import { sql } from "@payloadcms/db-postgres";
export async function quoteEvidenceReview(
  f: Awaited<ReturnType<typeof quotePrivateFixture>>,
  x: Awaited<ReturnType<typeof quoteEvidenceFixture>>,
  db: pg.Client,
  b: Awaited<ReturnType<typeof x.quote>>,
) {
  const failures: unknown[] = [];
  async function check(name: string, run: () => Promise<void>) {
    try {
      await run();
      console.log("PASS review regression", name);
    } catch (error) {
      failures.push(error);
      console.log("FAIL review regression", name);
    }
  }
  for (const kind of ["review", "receipt"] as const) {
    const e = await x.event(
      b,
      undefined,
      x.manager.id,
      kind === "review" ? "review" : "send",
      kind === "review" ? "approved" : "sent",
    );
    await check("pending " + kind + " prevents event update", async () => {
      const before = await databaseFingerprints(db);
      await f.transaction(async (req) => {
        await insertQuoteV3Evidence(
          f.p,
          req,
          kind,
          kind === "review" ? x.proof(b, e.row.id) : x.receipt(b, e, x.manager.id, null, "send"),
        );
        await db.query("BEGIN");
        try {
          await assert.rejects(
            () =>
              db.query(
                `WITH target AS (SELECT id FROM service_events WHERE id=$1
            FOR NO KEY UPDATE NOWAIT) UPDATE service_events e SET reason='PRIVATE concurrent mutation'
            FROM target WHERE e.id=target.id`,
                [e.row.id],
              ),
            (error: unknown) => (error as { code: string }).code === "55P03",
          );
        } finally {
          await db.query("ROLLBACK");
        }
      }, false);
      assert.deepEqual(await databaseFingerprints(db), before);
    });
    await check("event update precedes " + kind + " and is rechecked after lock", async () => {
      const observer = new pg.Client({ connectionString: process.env.DATABASE_URL });
      await observer.connect();
      let committed: Awaited<ReturnType<typeof databaseFingerprints>> | undefined;
      try {
        await assert.rejects(
          () =>
            f.transaction(async (req) => {
              const pid = (
                await executeSQL(f.p, (await req.transactionID)!, sql`SELECT pg_backend_pid() pid`)
              ).rows[0].pid;
              await db.query("BEGIN");
              await db.query(
                "UPDATE service_events SET reason='PRIVATE prior committed update' WHERE id=$1",
                [e.row.id],
              );
              const blocker = (await db.query("SELECT pg_backend_pid() pid")).rows[0].pid;
              let settled = false;
              const outcome = insertQuoteV3Evidence(
                f.p,
                req,
                kind,
                kind === "review"
                  ? x.proof(b, e.row.id)
                  : x.receipt(b, e, x.manager.id, null, "send"),
              )
                .then(
                  () => ({ error: new Accepted("stale event accepted") }),
                  (error: unknown) => ({ error }),
                )
                .finally(() => {
                  settled = true;
                });
              try {
                let blocked = false;
                const deadline = Date.now() + 5000;
                while (!blocked && !settled && Date.now() < deadline)
                  blocked = (
                    await observer.query("SELECT $2=ANY(pg_blocking_pids($1)) blocked", [
                      pid,
                      blocker,
                    ])
                  ).rows[0].blocked;
                assert.equal(blocked, true, "writer must wait on the existing event mutation");
                await db.query("COMMIT");
                committed = await databaseFingerprints(db);
              } finally {
                await db.query("ROLLBACK");
                await outcome;
              }
              throw (await outcome).error;
            }),
          bindingError,
        );
        assert.ok(committed);
        assert.deepEqual(await databaseFingerprints(db), committed);
      } finally {
        await observer.end();
      }
    });
  }
  for (const [kind, action, code, field, marker] of [
    ["receipt", "send", "sent", "reason", "PRIVATE_RECEIPT_REASON"],
    ["review", "review", "approved", "dedupe", "PRIVATE_PROOF_DEDUPE"],
  ] as const)
    await check(marker, async () => {
      const before = await databaseFingerprints(db);
      await assert.rejects(
        () =>
          f.transaction(async (req) => {
            const e = await x.event(b, req, x.manager.id, action, code);
            await f.p.update({
              collection: "service-events",
              id: e.row.id,
              req,
              data: { [field]: marker },
            });
            await insertQuoteV3Evidence(
              f.p,
              req,
              kind,
              kind === "review"
                ? x.proof(b, e.row.id)
                : x.receipt(b, e, x.manager.id, null, action),
            );
            await (await quoteV3StorageSession(f.p, req)).execute("SET CONSTRAINTS ALL IMMEDIATE");
            throwIfAccepted();
          }, false),
        bindingError,
      );
      assert.deepEqual(await databaseFingerprints(db), before);
    });
  await check("quote receipt creator", async () => {
    await assert.rejects(
      () =>
        f.transaction(async (req) => {
          const e = await x.event(b, req, x.manager.id, "quote", "saved");
          await insertQuoteV3Evidence(
            f.p,
            req,
            "receipt",
            x.receipt(b, e, x.manager.id, null, "quote"),
          );
          throwIfAccepted();
        }, false),
      bindingError,
    );
  });
  await check("quote receipt accepts its original creator", async () => {
    const before = await databaseFingerprints(db);
    await f.transaction(async (req) => {
      const e = await x.event(b, req, f.admin.id, "quote", "saved");
      await insertQuoteV3Evidence(f.p, req, "receipt", x.receipt(b, e, f.admin.id, null, "quote"));
    }, false);
    assert.deepEqual(await databaseFingerprints(db), before);
  });
  for (const reason of [
    "\u200b",
    "\u0301",
    "\u2800",
    "😀".repeat(1001),
    " leading reason",
    "trailing reason ",
  ])
    await check("native self review reason " + JSON.stringify(reason).slice(0, 45), async () => {
      await assert.rejects(
        () =>
          f.transaction(async (req) => {
            const e = await x.event(b, req, f.admin.id);
            const v = x.proof(b, e.row.id, f.admin.id, "approved", true);
            v.record.reason = reason;
            await (
              await quoteV3StorageSession(f.p, req)
            ).execute("SELECT set_config('hua.quote_v3_evidence','on',true)");
            await f.p.db.create({ collection: "service-quote-v3-review-proofs", req, data: v });
            throwIfAccepted();
          }, false),
        bindingError,
      );
    });
  for (const reason of ["明确确认成本未知", "😀".repeat(1000)])
    await check("native canonical reason accepted at UTF16 boundary", async () => {
      const before = await databaseFingerprints(db);
      await f.transaction(async (req) => {
        const e = await x.event(b, req, f.admin.id);
        const v = x.proof(b, e.row.id, f.admin.id, "approved", true);
        v.record.reason = reason;
        await (
          await quoteV3StorageSession(f.p, req)
        ).execute("SELECT set_config('hua.quote_v3_evidence','on',true)");
        await f.p.db.create({ collection: "service-quote-v3-review-proofs", req, data: v });
      }, false);
      assert.deepEqual(await databaseFingerprints(db), before);
    });
  const reference = b.lines[0].reference;
  for (const sources of [
    null,
    [],
    {},
    { ...reference.responsibilitySources, execution: null },
    { ...reference.responsibilitySources, undertaking: { kind: "unknown", basisRef: "valid" } },
    {
      ...reference.responsibilitySources,
      execution: { kind: "staff", id: "1", basisRef: "valid" },
    },
    {
      ...reference.responsibilitySources,
      execution: { kind: "staff", id: reference.subjectID + 1, basisRef: "valid" },
    },
    { ...reference.responsibilitySources, undertaking: { kind: "manual", basisRef: "\u200b" } },
  ])
    await check(
      "SQL source structure/type/binding rejects " + JSON.stringify(sources).slice(0, 50),
      async () => {
        const bad = { ...reference, responsibilitySources: sources };
        assert.equal(
          (
            await db.query("SELECT quote_v3_evidence_json($1::jsonb,'reference') v", [
              JSON.stringify(bad),
            ])
          ).rows[0].v,
          null,
        );
      },
    );
  if (failures.length) throw new AggregateError(failures, "Review regressions must reject");
}
function bindingError(error: unknown) {
  const e = error as { code?: string; cause?: { code?: string } };
  assert.equal(e.cause?.code ?? e.code, "23514", "a real binding rejection is required");
  return true;
}
class Accepted extends Error {}
function throwIfAccepted(): never {
  throw new Accepted("invalid evidence was accepted");
}

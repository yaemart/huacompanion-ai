import type { PostgresAdapter, MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";
await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-commission");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });

  try {
    const migration = await import("../../src/migrations/20261226_073000_finance_commission");
    const adapter = {
      db: { execute: (statement: string) => db.query(statement) },
    } as unknown as MigrateDownArgs & MigrateUpArgs;
    await db.query("BEGIN");
    try {
      await migration.down(adapter);
      await migration.up(adapter);
    } finally {
      await db.query("ROLLBACK");
    }
    const { attemptFixture } = await import("../helpers/finance-refund-attempts");
    const f = await attemptFixture(p, db, "commission");
    const { execute, review } = f;
    const refund = async (amount: number) => {
      const batch = await f.approve(amount, 0);
      const part = await batch.part(0);
      await execute(part.start(4));
      const done = await part.evidence(5);
      await execute(done.record);
      const verify = () => review(done.verify);
      return { part, verify };
    };
    const initial = await f.state();
    assert.equal(initial.installments[0].assigned, 80000n);
    console.log("PASS verified 800 CNY allocated and delivered");
    const first = await refund(5000);
    await first.verify();
    assert.equal((await f.state()).installments[0].R, 5000n);
    console.log("PASS verified refund 50");
    const { commissionDelta, commissionPosition } =
      await import("../../src/lib/finance/commission");
    const rate = { kind: "percentage" as const, basisPoints: 1000 };
    const approved = {
      grossMinor: 80000n,
      refundMinor: 5000n,
      calculation: rate,
      rounding: "half-up" as const,
      clawback: "recalculate" as const,
    };
    assert.equal(commissionDelta(approved, 8000n), -500n);
    assert.deepEqual(commissionPosition(7500n, 8000n), { payable: 0n, recoverable: 500n });
    const { partnerFixture } = await import("../helpers/finance-commission");
    const partner = await partnerFixture(p, f);
    const { propose, approve, status } = partner;
    const request = partner.request();
    assert.deepEqual(await status(), { status: "pending" });
    const { agreement, ...legacy } = request.basis;
    await assert.rejects(propose({ ...request, basis: legacy }), { status: 409 });
    for (const key of [
      "contractRef",
      "observationSeconds",
      "rounding",
      "clawback",
      "calculation",
    ]) {
      const incomplete = { ...agreement } as Record<string, unknown>;
      delete incomplete[key];
      await assert.rejects(
        propose({ ...request, basis: { ...request.basis, agreement: incomplete } }),
        { status: 400 },
      );
    }
    await assert.rejects(
      propose({ ...request, basis: { ...request.basis, attributionKey: randomUUID() } }),
      { status: 409 },
    );
    await assert.rejects(propose({ ...request, amountMinor: 8001 }), { status: 409 });
    await assert.rejects(propose(partner.request(null, 864000)), { status: 409 });
    console.log("PASS no implicit authority, amount or observation period");
    const saved = await propose(request);
    await assert.rejects(propose({ ...request, operationKey: randomUUID() }), { status: 409 });
    assert.deepEqual(await status(), { status: "pending" });
    const confirmation = partner.review(request, saved.objectID);
    const count = async () =>
      (
        await db.query(`SELECT (SELECT count(*) FROM finance_events) events,
 (SELECT count(*) FROM finance_outflows) journal,(SELECT count(*) FROM finance_receipts) receipts,
 (SELECT count(*) FROM finance_payable_adjustments) changes`)
      ).rows[0];
    const before = await count();
    await db.query(
      "ALTER TABLE finance_receipts ADD CONSTRAINT reject_partner CHECK(action<>'approve-payable') NOT VALID",
    );
    try {
      await assert.rejects(approve(confirmation), { status: 503 });
    } finally {
      await db.query("ALTER TABLE finance_receipts DROP CONSTRAINT reject_partner");
    }
    assert.deepEqual(await count(), before);
    await db.query(`CREATE FUNCTION corrupt_partner() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN NEW.signature:=repeat('0',64); RETURN NEW; END $$;
 CREATE TRIGGER corrupt_partner BEFORE INSERT ON finance_receipts FOR EACH ROW EXECUTE FUNCTION corrupt_partner()`);
    try {
      await assert.rejects(approve(confirmation), { status: 503 });
    } finally {
      await db.query(
        "DROP TRIGGER corrupt_partner ON finance_receipts; DROP FUNCTION corrupt_partner()",
      );
    }
    assert.deepEqual(await count(), before);
    const driver = p.db as unknown as PostgresAdapter;
    const transaction = driver.drizzle.transaction.bind(driver.drizzle);
    let committed = false;
    driver.drizzle.transaction = (async (fn, options) => {
      if (committed && options?.accessMode === "read only") throw Error("Unavailable");
      const value = await transaction(fn as never, options);
      if (options?.accessMode === "read write") {
        committed = true;
        throw Error("Lost response");
      }
      return value;
    }) as typeof transaction;
    try {
      await assert.rejects(approve(confirmation), { status: 503, outcome: "commit-unknown" });
    } finally {
      driver.drizzle.transaction = transaction;
    }
    const confirmed = await approve(confirmation);
    assert.deepEqual(await approve(confirmation), confirmed);
    const positions = async () => {
      const s = await status();
      assert.equal(s.status, "known");
      return s.accounts;
    };
    const changes = async () =>
      (
        await db.query(
          "SELECT payable_id,trigger_event,rule_version,amount_minor,direction FROM finance_payable_adjustments ORDER BY event_id,payable_id,trigger_event",
        )
      ).rows;
    const [original] = await positions();
    assert.equal(original.payable, 7500n);
    assert.equal((await changes()).length, 1);
    assert.equal(Number((await changes())[0].amount_minor), 500);
    console.log("PASS 800 less 50: 80 minus 5 once");
    const next = await refund(6);
    await db.query(
      "ALTER TABLE finance_payable_adjustments ADD CONSTRAINT reject_test_change CHECK(false) NOT VALID",
    );
    try {
      await assert.rejects(next.verify(), { status: 503 });
    } finally {
      await db.query("ALTER TABLE finance_payable_adjustments DROP CONSTRAINT reject_test_change");
    }
    assert.equal((await changes()).length, 1);
    assert.equal((await f.state()).installments[0].R, 5000n);
    const verified = await next.verify();
    assert.deepEqual(await next.verify(), verified);
    assert.equal((await positions())[0].booked, 7499n);
    console.log("PASS live cumulative rounding");

    await assert.rejects(propose(partner.request(null, 0, 2000)), { status: 409 });
    await assert.rejects(propose(partner.request(original.payableID + 1)), { status: 409 });
    const replacement = partner.request(original.payableID, 0, 2000);
    const created = await propose(replacement);
    const decision = partner.review(replacement, created.objectID);
    const { allocationRace } = await import("../helpers/finance-allocate-fixture");
    const [win, loss] = await allocationRace(p)(
      () => approve(decision),
      () => approve({ ...decision, operationKey: randomUUID() }),
    );
    if ("error" in win) throw win.error;
    assert.ok("error" in loss);
    assert.equal((loss.error as { status: number }).status, 409);
    const all = await positions();
    assert.deepEqual(
      all.map((a) => [a.booked, a.ruleVersion]),
      [
        [0n, 1],
        [14999n, 2],
      ],
    );
    const entries = await changes();
    const { readOperatingFacts } = await import("../../src/server/finance/operating-facts");
    const accountant = (await f.a.f.make(randomUUID())).user;
    await f.a.grant(Number(accountant.id), "reconcile", 1);
    const readInputs = () => readOperatingFacts(p, accountant, f.base.caseID);
    const revised = await readInputs();
    const corrections = revised.entries.filter(
      (e) => e.purpose === "adjustment" && e.version === 2,
    );
    assert.equal(corrections.length, 1);
    assert.deepEqual(
      corrections[0].portions,
      entries.slice(3).map((c) => ({
        payableID: c.payable_id,
        originalEvent: c.trigger_event,
        direction: c.direction,
        amountMinor: String(c.amount_minor),
      })),
    );
    assert.equal(entries.length, 5);
    assert.deepEqual(
      entries.slice(3).map((c) => c.trigger_event),
      entries.slice(0, 2).map((c) => c.trigger_event),
    );
    assert.deepEqual(
      entries.slice(0, 3).map((c) => c.rule_version),
      [1, 1, 1],
    );
    assert.deepEqual(
      entries.slice(3).map((c) => c.rule_version),
      [2, 2],
    );
    console.log(
      "PASS replacement reverses only old partner, backfills two distinct sources at new rate",
    );
    const { recoveryFixture } = await import("../helpers/finance-refund-reversal");
    const r = await recoveryFixture(p, db, f, first.part);
    const recovery = await r.proof();
    await execute(recovery.request);
    const restored = await review(recovery.review);
    assert.deepEqual(await review(recovery.review), restored);
    const recovered = (await readInputs()).entries;
    assert.deepEqual(
      recovered.find((e) => e.purpose === "refund-reversal")?.refundSource,
      recovered.find((e) => e.purpose === "refund")?.refundSource,
    );
    assert.deepEqual(
      (await positions()).map((a) => a.booked),
      [0n, 15999n],
    );
    assert.equal((await changes()).length, 6);
    assert.equal((await changes()).at(-1).direction, "increase");
    assert.equal(
      (await db.query("SELECT count(*) FROM finance_outflow_pending WHERE purpose='supplier'"))
        .rows[0].count,
      "3",
    );
    console.log("PASS recovery applied once, supplier sources stay independent");
    await db.query("BEGIN");
    try {
      await assert.rejects(migration.down(adapter), { code: "23514" });
    } finally {
      await db.query("ROLLBACK");
    }
    await partner.revoke();
    await assert.rejects(propose(request), { status: 404 });
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { sql } = await import("@payloadcms/db-postgres");
    const hold = await attemptFixture(p, db, "commission");
    const team = await partnerFixture(p, hold);
    const order = team.request();
    const candidate = await team.propose(order);
    const decision2 = team.review(order, candidate.objectID);
    const conflicting = team.request(null, 0, 2000, order.basis.agreement, order.beneficiaryRef);
    const { commissionBasis } = await import("../../src/server/finance/commission-payable");
    const { parseOutflow } = await import("../../src/lib/finance/outflow-protocol");
    const snapshot = await hold.state();
    const proposed = parseOutflow(order);
    const reviewed = parseOutflow(decision2);
    assert.equal(proposed.action, "propose-payable");
    assert.equal(reviewed.action, "approve-payable");
    const v = snapshot.source.versions.at(-1)!;
    const kept = structuredClone(v);
    kept.version++;
    kept.digest = "a".repeat(64);
    const deposit = kept.plan.lines.find((l) => l.purpose === "deposit")!;
    deposit.publicNote = "Updated deposit only";
    const updated = { ...reviewed, termsVersion: kept.version, termsDigest: kept.digest };
    const amended = {
      ...snapshot,
      source: { ...snapshot.source, ...kept, versions: [...snapshot.source.versions, kept] },
    };
    const unrelated = {
      ...snapshot.payments[0],
      amounts: new Map<string, bigint>(),
      reconciliationHold: true,
    };
    const check = (state: typeof snapshot, cmd: typeof reviewed) =>
      financeStorage(p, true, (ctx) => commissionBasis(ctx, state, cmd, proposed));
    const originalLines = await check(snapshot, reviewed);
    assert.deepEqual(await check(amended, updated), originalLines);
    assert.deepEqual(
      await check({ ...snapshot, payments: [...snapshot.payments, unrelated] }, reviewed),
      originalLines,
    );
    await assert.rejects(
      check(
        {
          ...snapshot,
          payments: snapshot.payments.map((p) => ({ ...p, reconciliationHold: true })),
        },
        reviewed,
      ),
      { status: 409 },
    );
    const intermediate = structuredClone(kept);
    intermediate.plan.lines[0].amountMinor++;
    const restoredVersion = { ...kept, version: kept.version + 1, digest: "b".repeat(64) };
    await assert.rejects(
      check(
        {
          ...snapshot,
          source: {
            ...snapshot.source,
            ...restoredVersion,
            versions: [v, intermediate, restoredVersion],
          },
        },
        { ...reviewed, termsVersion: restoredVersion.version, termsDigest: restoredVersion.digest },
      ),
      { status: 409 },
    );
    console.log(
      "PASS unchanged service survives unrelated terms and holds, intervening change rejected",
    );
    await assert.rejects(team.propose(conflicting), { status: 409 });
    const blockedRoot = (await hold.state()).payments[0].rootID;
    await financeStorage(p, false, async ({ query }) => {
      await query(
        sql`INSERT INTO finance_adjustment_blocks(root_id,reason) VALUES(${blockedRoot},'dispute')`,
      );
    });
    await assert.rejects(team.approve(decision2), { status: 409 });
    assert.deepEqual(await team.status(), { status: "pending" });
    console.log("PASS approval rechecks service root, original rule cannot be replaced");
    const { restore } = await import("../helpers/finance-storage-fixture");
    await restore(db);
    console.log("PASS role loss, downgrade refusal and PG15 restore");
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

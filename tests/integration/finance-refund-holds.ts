import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";

await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-refund-holds");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { holdFixture } = await import("../helpers/finance-refund-holds");
    const { allocationRace } = await import("../helpers/finance-allocate-fixture");
    const { refundCommand } = await import("../../src/server/finance/commands");
    const snapshot = async () =>
      Promise.all(
        [
          "finance_events",
          "finance_outflows",
          "finance_refunds",
          "finance_refund_rights",
          "finance_refund_parts",
          "finance_outflow_sources",
          "finance_receipts",
        ].map(async (table) => (await db.query("SELECT count(*) FROM " + table)).rows[0].count),
      );
    for (const reverse of [false, true]) {
      const f = await holdFixture(p, db);
      const { prepare, overview, state, approver } = f;
      const left = await prepare(40000, 0);
      const right = await prepare(0, 30000);
      const [winner, loser] = reverse ? [right, left] : [left, right];
      const { approval, objectID } = winner;
      const amount = reverse ? 30000 : 40000;
      const remaining = 55000 - amount;
      assert.equal(winner.limit, "55000");
      assert.equal(winner.publicLimit, null);
      await assert.rejects(
        refundCommand(p, approver, { ...approval, consentDigest: approval.termsDigest }),
        { status: 409 },
      );
      await assert.rejects(
        refundCommand(p, approver, {
          ...approval,
          entries: approval.entries.map((e) => ({ ...e, destinationRef: randomUUID() })),
        }),
        { status: 409 },
      );
      const [ok, no] = await allocationRace(p)(winner.send, loser.send);
      assert.ok("value" in ok, JSON.stringify(ok));
      assert.ok("error" in no);
      assert.equal(Reflect.get(no.error as object, "status"), 409);
      assert.deepEqual(await winner.send(), ok.value);
      const change = (patch: object) => refundCommand(p, approver, { ...approval, ...patch });
      await assert.rejects(change({ operationKey: randomUUID() }), { status: 409 });
      await assert.rejects(change({ consentDigest: approval.termsDigest }), { status: 409 });
      const view = await overview(objectID);
      assert.equal(view.status, "approved");
      const part = (await state()).installments[0];
      assert.equal(part.H, BigInt(amount));
      assert.equal(part.R, 15000n);
      const next = await prepare(reverse ? remaining : 0, reverse ? 0 : remaining);
      assert.equal(next.limit, String(remaining));
      await assert.rejects(prepare(reverse ? remaining + 1 : 0, reverse ? 0 : remaining + 1), {
        status: 409,
      });
      const lower = await prepare(
        reverse ? remaining + 1 : 0,
        reverse ? 0 : remaining + 1,
        false,
        0,
      );
      await assert.rejects(lower.send(), { status: 409 });
      if (reverse) {
        await f.withdraw();
        await assert.rejects(next.send(), { status: 403 });
      } else {
        await next.send();
        assert.equal((await state()).installments[0].H, 55000n);
        const line = (await state()).installments[0];
        assert.equal(line.topUp, 15000n);
        const topUp = await f.a.command(
          await f.a.pay(15000),
          f.a.part(0, 0, 15000, line.lineRevision, line.installmentRevision),
        );
        await f.a.send(topUp);
        assert.equal((await state()).installments[0].assigned, 115000n);
        await assert.rejects(prepare(0, 1), { status: 409 });
        await f.revoke();
        await assert.rejects(winner.send(), { status: 404 });
      }
      console.log("PASS hold FIN05/T10", amount, remaining);
    }
    const f = await holdFixture(p, db);
    const { prepare, proposer, overview, state } = f;
    await f.a.grant(Number(proposer.user.id), "approve-refund", 5);
    const batch = await prepare(10000, 40000);
    await assert.rejects(
      refundCommand(p, proposer, { ...batch.approval, expectedActorID: proposer.user.id }),
      { status: 403 },
    );
    const second = await prepare(0, 10000);
    await second.send();
    const before = await snapshot();
    await assert.rejects(batch.send(), { status: 409 });
    assert.deepEqual(await snapshot(), before);
    assert.equal((await state()).installments[0].H, 10000n);
    const cancel = (cmd: unknown) => refundCommand(p, proposer, cmd);
    await cancel(await second.cancel(0));
    const split = await prepare(10000, 40000);
    const baseline = await snapshot();
    await db.query(
      "ALTER TABLE finance_receipts ADD CONSTRAINT hold_failure CHECK(false) NOT VALID",
    );
    try {
      await assert.rejects(split.send(), { status: 503 });
    } finally {
      await db.query("ALTER TABLE finance_receipts DROP CONSTRAINT hold_failure");
    }
    assert.deepEqual(await snapshot(), baseline);
    assert.equal((await state()).installments[0].H, 0n);
    await db.query(`CREATE FUNCTION bad_hold_signature() RETURNS trigger LANGUAGE plpgsql AS $$
     BEGIN NEW.signature:=repeat('0',64); RETURN NEW; END $$;
     CREATE TRIGGER bad_hold_signature BEFORE INSERT ON finance_receipts FOR EACH ROW EXECUTE FUNCTION bad_hold_signature()`);
    try {
      await assert.rejects(split.send(), { status: 503 });
    } finally {
      await db.query(
        "DROP TRIGGER bad_hold_signature ON finance_receipts; DROP FUNCTION bad_hold_signature()",
      );
    }
    assert.deepEqual(await snapshot(), baseline);
    const adapter = p.db as unknown as PostgresAdapter;
    const transaction = adapter.drizzle.transaction.bind(adapter.drizzle);
    let committed = false;
    adapter.drizzle.transaction = (async (fn, options) => {
      if (committed && options?.accessMode === "read only") throw Error("Unavailable");
      const value = await transaction(fn as never, options);
      if (options?.accessMode === "read write") {
        committed = true;
        throw Error("Lost acknowledgement");
      }
      return value;
    }) as typeof transaction;
    try {
      await assert.rejects(split.send(), { status: 503, outcome: "commit-unknown" });
    } finally {
      adapter.drizzle.transaction = transaction;
    }
    await split.send();
    assert.equal((await state()).installments[0].H, 50000n);
    const release = await split.cancel(0);
    await assert.rejects(cancel({ ...release, hold: { ...release.hold, holdKey: randomUUID() } }), {
      status: 409,
    });
    const receipt = await cancel(release);
    assert.deepEqual(await cancel(release), receipt);
    await assert.rejects(cancel({ ...release, operationKey: randomUUID(), expectedRevision: 5 }), {
      status: 409,
    });
    assert.equal((await state()).installments[0].H, 40000n);
    assert.equal((await overview(split.objectID)).status, "partially-cancelled");
    await cancel(await split.cancel(1, 5));
    assert.equal((await overview(split.objectID)).status, "cancelled");
    assert.equal((await state()).installments[0].H, 0n);
    console.log(
      "PASS hold second part conflict, full rollback, commit unknown and partial release",
    );
    const over = await prepare(0, 10000, true);
    const initial = await state();
    await over.send();
    const reserved = await state();
    assert.deepEqual(reserved.installments, initial.installments);
    const payment = reserved.payments.find((v) => v.surplus.size)!;
    assert.equal(payment.unallocated, 0n);
    assert.equal([...payment.surplus.values()][0].H, 10000n);
    await cancel(await over.cancel(0));
    const restored = await state();
    assert.equal(restored.payments.find((v) => v.id === payment.id)!.unallocated, 10000n);
    assert.deepEqual(restored.installments, initial.installments);
    console.log("PASS hold surplus U restored, coverage unchanged");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { sql } = await import("@payloadcms/db-postgres");
    const blocked = await prepare(10000, 0);
    await financeStorage(p, false, async ({ query }) => {
      await query(
        sql`INSERT INTO finance_adjustment_blocks(root_id,reason) VALUES(${payment.rootID},'unknown')`,
      );
    });
    await assert.rejects(blocked.send(), { status: 409 });
    assert.equal((await state()).installments[0].H, 0n);
    console.log("PASS hold conflicting sibling blocked");
    const staged = await holdFixture(p, db, "split");
    const used = await staged.prepare(25000, 0);
    await used.send();
    const [, paid] = (await staged.state()).installments;
    const topUp = await staged.a.command(
      await staged.a.pay(15000),
      staged.a.part(0, 1, 15000, paid.lineRevision, paid.installmentRevision),
    );
    await staged.a.send(topUp);
    await assert.rejects(staged.prepare(0, 1), { status: 409 });
    const siblings = await holdFixture(p, db, "siblings");
    await (await siblings.prepare(1, 0, false, 0)).send();
    const duplicate = await siblings.prepare(0, 1, false, 0);
    await assert.rejects(duplicate.send(), { status: 409 });
    const distinct = await siblings.prepare(0, 1, false, 0, randomUUID());
    await distinct.send();
    assert.deepEqual(
      (await siblings.state()).installments.map((i) => i.H),
      [1n, 1n],
    );
    console.log("PASS hold installment replenishment and fee evidence across lines");
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

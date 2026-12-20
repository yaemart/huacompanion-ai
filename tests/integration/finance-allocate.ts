import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";
await financePreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { allocationFixture } = await import("../helpers/finance-allocate-fixture");
    const a = await allocationFixture(p, db);
    const { f, part, pay, command, send, termsID, plan } = a;
    const payment = await pay(100);
    const first = await command(payment, part(0, 0, 40));
    const { readFinanceReceipt } = await import("../../src/server/finance/commands");
    const { readBalances, readCoverage } = await import("../../src/server/finance/balances");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { upgrade, downgradeAllocations, restore } =
      await import("../helpers/finance-storage-fixture");
    const { observeLifecycleRace } = await import("../helpers/quote-lifecycle-race-fixture");
    const { coverage } = await import("../../src/lib/finance/coverage");
    const balances = (g = a) =>
      financeStorage(p, true, (ctx) => readBalances(ctx, g.f.caseID, g.termsID));
    const current = async (g = a) => {
      const state = await balances(g);
      assert.ok(state);
      return state;
    };
    const cover = () => financeStorage(p, true, (ctx) => readCoverage(ctx, f.caseID, termsID));
    const counts = async () =>
      (
        await db.query(`SELECT
      (SELECT count(*) FROM finance_allocation_batches) batches,
      (SELECT count(*) FROM finance_allocations) details,
      (SELECT count(*) FROM finance_events) events,
      (SELECT count(*) FROM finance_receipts) receipts`)
      ).rows[0];
    await upgrade(db, "allocate");
    const legacyID = f.x.f.neighbor.c.id;
    const legacy = await financeStorage(p, true, (ctx) => readBalances(ctx, legacyID));
    assert.equal(legacy.status, "unknown");
    await assert.rejects(
      financeStorage(p, true, (ctx) => readCoverage(ctx, legacyID, termsID)),
      { status: 503 },
    );
    await assert.rejects(
      financeStorage(p, true, (ctx) => readCoverage(ctx, f.caseID, termsID + 1)),
      { status: 409 },
    );
    await db.query("ALTER TABLE finance_allocations RENAME TO unavailable_allocations");
    try {
      await assert.rejects(cover(), { status: 503 });
    } finally {
      await db.query("ALTER TABLE unavailable_allocations RENAME TO finance_allocations");
    }
    const initial = await current();
    assert.equal(initial.groups[0].status, "unpaid");
    assert.equal(initial.groups[0].unallocated, 100n);
    assert.equal(initial.groups[0].excess, 0n);
    assert.equal(initial.payments[0].revision, 2);
    assert.equal((await cover())[0].gap, 100n);
    await f.denied(() => send({ ...first, termsDigest: "0".repeat(64) }));
    await f.denied(() => send({ ...first, expectedCaseRevision: first.expectedCaseRevision + 1 }));
    await f.denied(() => send({ ...first, caseID: f.x.f.foreignCase.c.id }), 404);
    await f.denied(() => send({ ...first, expectedActorID: f.actor.id }), 403);
    await f.denied(() => send({ ...first, objectID: 2147483647 }), 404);
    await f.denied(() => send({ ...first, termsVersion: 2 }));
    await f.denied(() => send({ ...first, effectiveFingerprint: "b".repeat(64) }));
    for (const change of [
      { currency: "USD" },
      { purpose: "deposit" },
      { sourceVersion: 999 },
      { installmentID: randomUUID() },
      { lineId: plan.lines[1].lineId },
      { lineRevision: 2 },
      { installmentRevision: 2 },
    ]) {
      await f.denied(() => send({ ...first, entries: [{ ...first.entries[0], ...change }] }));
    }
    await f.denied(
      () =>
        send({
          ...first,
          entries: [{ ...first.entries[0], payee: { kind: "provider", id: 1 }, purpose: "direct" }],
        }),
      403,
    );
    await f.denied(() => send({ ...first, entries: [first.entries[0], first.entries[0]] }), 400);
    await f.denied(async () => send(await command(payment, part(0, 0, 70), part(0, 1, 31))));
    const assigned = await send(first);
    assert.equal(assigned.revision, 3);
    assert.deepEqual(await send(first), assigned);
    const pending = await current();
    assert.deepEqual([pending.payments[0].assigned, pending.payments[0].unallocated], [40n, 60n]);
    assert.equal(pending.groups[0].status, "partial");
    assert.equal(pending.installments[0].itemID, null);
    assert.equal((await cover())[0].gap, 60n);
    const last = await command(assigned, part(0, 0, 60, 2, 2));
    await f.denied(() => send({ ...last, operationKey: first.operationKey }));
    await f.denied(() => send({ ...last, batchKey: first.batchKey }));
    await f.denied(() =>
      send({
        ...last,
        entries: [{ ...last.entries[0], sourceDetailID: first.entries[0].sourceDetailID }],
      }),
    );
    await f.denied(async () => send(await command(assigned, part(0, 1, 61, 2, 1))));
    await f.denied(async () => send(await command(assigned, part(0, 0, 1, 2, 1))));
    const before = await counts();
    for (const [table, condition] of [
      ["finance_allocations", "ordinal<>2"],
      ["finance_receipts", "action<>'allocate'"],
    ]) {
      await db.query(
        "ALTER TABLE " +
          table +
          " ADD CONSTRAINT injected_failure CHECK(" +
          condition +
          ") NOT VALID",
      );
      try {
        await f.denied(
          async () => send(await command(assigned, part(0, 0, 20, 2, 2), part(0, 1, 40, 2, 1))),
          503,
        );
      } finally {
        await db.query("ALTER TABLE " + table + " DROP CONSTRAINT injected_failure");
      }
      assert.deepEqual(await counts(), before);
    }
    const race = async (first: () => Promise<unknown>, second: () => Promise<unknown>) => {
      const find = p.findByID.bind(p);
      let held = false;
      return observeLifecycleRace(
        p,
        726271,
        (stop) => {
          p.findByID = (async (opts: Parameters<typeof find>[0]) => {
            const value = await find(opts);
            if (!held && opts.collection === "service-cases") {
              held = true;
              await stop(opts.req!);
            }
            return value;
          }) as typeof find;
          return () => {
            p.findByID = find;
          };
        },
        first,
        second,
      );
    };
    const [win, lose] = await race(
      () => send(last),
      async () => send(await command(assigned, part(0, 1, 60, 2, 1))),
    );
    if ("error" in win) throw win.error;
    assert.ok(
      "error" in lose && lose.error instanceof Error && Reflect.get(lose.error, "status") === 409,
    );
    const state = await current();
    assert.deepEqual(
      [
        state.payments[0].assigned,
        state.payments[0].unallocated,
        Number((await counts()).batches) - Number(before.batches),
      ],
      [100n, 0n, 1],
    );
    assert.equal(state.installments[0].gap, 0n);
    assert.equal(state.installments[1].gap, BigInt(plan.lines[0].amountMinor - 100));
    console.log(
      "PASS FIN02 two sessions contest last 60, payment 100 assigned once; source, batch, scope and rollback",
    );
    await a.itemize();
    assert.ok((await current()).installments.every((row) => row.itemID !== null));
    assert.deepEqual(await send(first), assigned);
    assert.deepEqual(
      await readFinanceReceipt(p, { kind: "staff", user: f.independent }, first.operationKey),
      assigned,
    );
    const excess = await pay(plan.totalMinor);
    const wrong = await command(excess, part(2, 0, 1));
    await f.denied(() =>
      send({
        ...wrong,
        entries: [{ ...wrong.entries[0], beneficiary: { kind: "provider", id: 2147483647 } }],
      }),
    );
    await f.denied(async () => send(await command(excess, part(0, 0, 1, 3, 3))));
    await f.denied(async () =>
      send(await command(excess, part(1, 0, plan.lines[1].amountMinor), part(1, 0, 1))),
    );
    const finish = await command(
      excess,
      part(0, 1, plan.lines[0].amountMinor - 100, 3),
      part(1, 0, plan.lines[1].amountMinor),
      part(2, 0, plan.lines[2].amountMinor),
    );
    const [bad, good] = await race(
      () => send({ ...finish, operationKey: randomUUID(), termsDigest: "b".repeat(64) }),
      () => send(finish),
    );
    assert.ok(
      "error" in bad && bad.error instanceof Error && Reflect.get(bad.error, "status") === 409,
    );
    if ("error" in good) throw good.error;
    const full = await current();
    const group = full.groups[0];
    assert.equal(group.status, "overpaid");
    assert.equal(group.unallocated, 100n);
    assert.equal(group.excess, 100n);
    assert.equal(group.service, BigInt(plan.lines[0].amountMinor));
    assert.equal(group.deposits, BigInt(plan.lines[1].amountMinor));
    assert.equal(group.collections, BigInt(plan.lines[2].amountMinor));
    assert.deepEqual(full.installments.at(-1)?.beneficiary, plan.lines[2].beneficiary);
    assert.ok(full.installments.every((row) => row.gap === 0n));
    const held = coverage(100n, [{ A: 100n, H: 30n, R: 0n, S: 0n, J: 0n }]);
    const refunded = coverage(100n, [{ A: 100n, H: 0n, R: 30n, S: 0n, J: 0n }]);
    assert.deepEqual([held.gap, refunded.gap, held.topUp, refunded.topUp], [30n, 30n, 0n, 30n]);
    console.log(
      "PASS FIN04 itemization, per-installment caps, deposit, collection, excess and hold versus refund",
    );
    const b = await allocationFixture(p, db, true);
    const directAmount = b.plan.lines[1].amountMinor;
    const direct = await b.pay(directAmount);
    const order = await b.command(direct, b.part(1, 0, 1), b.part(1, 0, directAmount - 1));
    await b.f.denied(() => b.send({ ...order, objectID: payment.objectID }), 404);
    await b.send(order);
    const split = await current(b);
    assert.equal(
      split.installments.find((i) => i.lineId === b.plan.lines[1].lineId)?.installmentRevision,
      2,
    );
    const provider = split.groups.find((g) => g.payee.kind === "provider")!;
    assert.deepEqual(
      [provider.status, provider.huaCash, provider.direct, provider.collections],
      ["paid", 0n, BigInt(directAmount), 0n],
    );
    // Reverse the two valid destinations on a fresh contract with the same remaining 60.
    const other = await allocationFixture(p, db);
    const principal = await other.pay(100);
    const partial = await other.send(await other.command(principal, other.part(0, 0, 40)));
    const later = await other.command(partial, other.part(0, 1, 60, 2, 1));
    const earlier = await other.command(partial, other.part(0, 0, 60, 2, 2));
    const [won, lost] = await race(
      () => other.send(later),
      () => other.send(earlier),
    );
    if ("error" in won) throw won.error;
    assert.ok(
      "error" in lost && lost.error instanceof Error && Reflect.get(lost.error, "status") === 409,
    );
    const reversed = await current(other);
    assert.deepEqual(
      [
        reversed.payments[0].assigned,
        reversed.payments[0].unallocated,
        reversed.installments[0].gap,
        reversed.installments[1].assigned,
      ],
      [100n, 0n, 60n, 60n],
    );
    console.log("PASS FIN02 reversed valid contenders leave first installment short by 60");
    await db.query("BEGIN");
    try {
      await assert.rejects(downgradeAllocations(db), /Preserve finance allocations/);
    } finally {
      await db.query("ROLLBACK");
    }
    await restore(db);
    await a.revoke();
    for (const operationKey of [first.operationKey, randomUUID(), payment.operationKey]) {
      await f.denied(() => send({ ...first, operationKey }), 403);
    }
    await db.query("ALTER TABLE finance_receipts DISABLE TRIGGER finance_append");
    try {
      await db.query("DELETE FROM finance_receipts WHERE operation_key=$1", [finish.operationKey]);
    } finally {
      await db.query("ALTER TABLE finance_receipts ENABLE TRIGGER finance_append");
    }
    await assert.rejects(balances(), { status: 503 });
    await db.query("ALTER TABLE finance_allocations DISABLE TRIGGER finance_append");
    try {
      await db.query("UPDATE finance_allocations SET amount_minor=2 WHERE source_detail_id=$1", [
        order.entries[0].sourceDetailID,
      ]);
    } finally {
      await db.query("ALTER TABLE finance_allocations ENABLE TRIGGER finance_append");
    }
    await b.f.denied(() => b.send(order), 503);
    await assert.rejects(balances(b), { status: 503 });
    console.log(
      "PASS FIN02 direct payment, cross-case rejection, revocation, upgrade, restore, damaged detail refused",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

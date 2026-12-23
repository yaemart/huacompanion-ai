import assert from "node:assert/strict";
import test from "node:test";
import { coverage } from "../src/lib/finance/coverage.ts";
import {
  payableBalance,
  refundLimit,
  type Due,
  type Right,
  type Part,
} from "../src/lib/finance/settlement-math.ts";

const first = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const second = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const bucket = { currency: "CNY", payee: { kind: "company" } } as const;
const fee = { ...bucket, sourceID: second, amount: 10_000n };
const source: Part = {
  ...bucket,
  sourceDetailID: first,
  A: 100_000n,
  R: 0n,
  H: 0n,
  S: 0n,
  J: 0n,
};
const right: Right = {
  ...bucket,
  principal: source.A,
  retained: 0n,
  nonRefundableFees: [],
  refunded: 0n,
  held: 0n,
};
const sim = { ...right, retained: 20_000n, nonRefundableFees: [fee], refunded: 15_000n };

test("FIN05 SIM-02 keeps an unknown refund reserved and counts verification only once", () => {
  function remaining(refunded: bigint, held: bigint) {
    return refundLimit({ ...sim, refunded, held }, [{ ...source, R: refunded, H: held }]);
  }
  assert.equal(remaining(15_000n, 0n), 55_000n);
  assert.equal(remaining(15_000n, 40_000n), 15_000n);
  assert.equal(remaining(15_000n, 30_000n), 25_000n);
  assert.equal(remaining(55_000n, 0n), 15_000n);
  assert.equal(remaining(70_000n, 0n), 0n);
  assert.throws(() => remaining(70_001n, 0n));
});

test("a partial request cannot forget previous refunds on another payment", () => {
  const part = { ...source, A: 60_000n };
  const other = { ...source, sourceDetailID: second, A: 40_000n, R: 15_000n };
  assert.equal(refundLimit(sim, []), 0n);
  assert.equal(refundLimit(sim, [part]), 55_000n);
  assert.equal(refundLimit(sim, [other]), 25_000n);
  assert.equal(refundLimit(sim, [part, other]), 55_000n);
  assert.equal(refundLimit(sim, [other, part]), 55_000n);
  assert.throws(() => refundLimit(sim, [part, { ...part, sourceDetailID: first.toUpperCase() }]));
});

test("nonrefundable evidence is counted once, contradictory evidence stops calculation", () => {
  const copy = { ...fee, sourceID: second.toUpperCase() };
  const parts = [{ ...source, R: sim.refunded }];
  assert.equal(refundLimit({ ...sim, nonRefundableFees: [fee, copy] }, parts), 55_000n);
  for (const bad of [
    { ...copy, amount: 1n },
    { ...copy, currency: "USD" as const },
    { ...copy, payee: { kind: "provider" as const, id: 3 } },
    { ...copy, sourceID: "" },
    { ...copy, amount: 0n },
    { ...copy, amount: 1_000_000_001n },
  ]) {
    assert.throws(() => refundLimit({ ...sim, nonRefundableFees: [fee, bad] }, parts));
  }
});

const hundred = { ...source, A: 10_000n };
test("FIN05 refund hold reduces coverage immediately but only verification permits top-up", () => {
  const held = { ...hundred, H: 3_000n };
  const paid = { ...hundred, R: 3_000n };
  for (const [part, topUp] of [
    [held, 0n],
    [paid, 3_000n],
  ] as const) {
    const result = coverage(10_000n, [part]);
    assert.equal(result.gap, 3_000n);
    assert.equal(result.topUp, topUp);
    assert.equal(
      refundLimit({ ...right, principal: part.A, refunded: part.R, held: part.H }, [part]),
      7_000n,
    );
  }
  assert.equal(coverage(7_000n, [paid]).topUp, 0n);
  assert.equal(coverage(10_000n, [paid, { ...hundred, A: 3_000n }]).gap, 0n);
});

test("FIN07 remittance competes with refunds by source without reducing customer coverage", () => {
  for (const part of [
    { ...hundred, S: 8_000n },
    { ...hundred, J: 8_000n },
  ]) {
    assert.equal(refundLimit({ ...right, principal: part.A }, [part]), 2_000n);
    assert.equal(coverage(part.A, [part]).gap, 0n);
    assert.throws(() =>
      refundLimit({ ...right, held: 5_000n }, [
        { ...part, H: 5_000n },
        { ...source, sourceDetailID: second, A: 90_000n },
      ]),
    );
  }
  assert.equal(coverage(10_000n, [{ ...hundred, H: 5_000n }]).free, 5_000n);
  const restricted = { ...hundred, retained: 1_000n, disputed: 2_000n };
  assert.equal(refundLimit({ ...right, retained: 1_000n }, [restricted]), 7_000n);
});

test("reject inconsistent currency, payee, negative balances and invalid single entries", () => {
  const provider = { kind: "provider", id: 7 } as const;
  assert.equal(
    refundLimit({ ...right, payee: provider }, [{ ...source, payee: provider }]),
    source.A,
  );
  assert.throws(() =>
    refundLimit({ ...right, payee: provider }, [{ ...source, payee: { ...provider, id: 8 } }]),
  );
  for (const part of [
    { ...source, currency: "EUR" as const },
    { ...source, payee: provider },
    { ...source, A: 1_000_000_001n },
    { ...source, R: -1n },
    { ...source, disputed: 1n, H: source.A },
  ])
    assert.throws(() => refundLimit(right, [part]));
  for (const bad of [
    { ...right, principal: -1n },
    { ...right, held: -1n },
    { ...right, refunded: -1n },
    { ...right, retained: -1n },
    { ...right, held: 1 as unknown as bigint },
    { ...right, currency: "XYZ" as Right["currency"] },
  ])
    assert.throws(() => refundLimit(bad, []));
});

test("per-source caps do not truncate valid cumulative principal", () => {
  const max = { ...source, A: 1_000_000_000n };
  const parts = [max, { ...max, sourceDetailID: second }];
  assert.equal(refundLimit({ ...right, principal: 2n * max.A }, parts), 2_000_000_000n);
});

const due: Due = {
  currency: "CNY",
  approved: 50_000n,
  increases: 0n,
  reductions: 0n,
  settled: 30_000n,
  held: 12_000n,
  disputed: 0n,
  heldInDispute: 0n,
};

test("FIN07 partial settlement, failed attempt and downward adjustment keep recovery separate", () => {
  assert.deepEqual(payableBalance(due), { available: 8_000n, recovery: 0n });
  const released = { ...due, held: 0n };
  assert.deepEqual(payableBalance(released), { available: 20_000n, recovery: 0n });
  const reduced = { ...released, reductions: 25_000n };
  assert.deepEqual(payableBalance(reduced), { available: 0n, recovery: 5_000n });
  assert.deepEqual(payableBalance({ ...reduced, increases: 5_000n }), {
    available: 0n,
    recovery: 0n,
  });
});

test("T18 only freezes the disputed portion once, including overlap with pending settlement", () => {
  const segment = { ...due, approved: 24_000n, settled: 10_000n, disputed: 6_000n, held: 0n };
  assert.deepEqual(payableBalance(segment), { available: 8_000n, recovery: 0n });
  for (const overlap of [0n, 2_000n, 4_000n]) {
    const item = { ...segment, held: 4_000n, heldInDispute: overlap };
    assert.deepEqual(payableBalance(item), { available: 4_000n + overlap, recovery: 0n });
  }
});

test("invalid overlaps, negative amounts and unknown currencies fail closed", () => {
  for (const field of [
    "approved",
    "settled",
    "held",
    "disputed",
    "heldInDispute",
    "increases",
    "reductions",
  ]) {
    assert.throws(() => payableBalance({ ...due, [field]: -1n }));
  }
  assert.throws(() => payableBalance({ ...due, heldInDispute: 1n }));
  assert.throws(() => payableBalance({ ...due, disputed: 20_000n, heldInDispute: 12_001n }));
  assert.throws(() => payableBalance({ ...due, currency: "XYZ" as Due["currency"] }));
  assert.throws(() => payableBalance({ ...due, approved: 1_000_000_001n }));
});

test("selected entitlement slices must reconcile with the full snapshot before netting", () => {
  const partial = { ...source, A: 60_000n, R: 15_000n, H: 5_000n };
  const snapshot = { ...sim, held: 5_000n };
  assert.equal(refundLimit(snapshot, [partial]), 40_000n);
  for (const part of [
    { ...partial, R: 15_001n },
    { ...partial, H: 5_001n },
    { ...partial, A: 100_001n },
    { ...source, A: 80_001n },
  ])
    assert.throws(() => refundLimit(snapshot, [part]));
  assert.throws(() => refundLimit(snapshot, [partial, { ...partial, sourceDetailID: second }]));
});

test("remaining payment, held and refunded slices reconcile across multiple sources", () => {
  const snapshot = { ...sim, held: 5_000n };
  const left = { ...source, A: 60_000n, R: 10_000n, H: 5_000n };
  const other = { ...source, sourceDetailID: second, A: 40_000n, R: 5_000n };
  assert.equal(refundLimit(snapshot, [other, left]), 50_000n);
  assert.throws(() => refundLimit(snapshot, [left, { ...other, R: 5_001n }]));
  assert.throws(() => refundLimit(snapshot, [left, { ...other, H: 1n }]));
  assert.throws(() => refundLimit(snapshot, [left, { ...other, A: 40_001n }]));
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  costOf,
  groupCost,
  minuteVariance,
  parseAnchor,
  parseSource,
  rateAt,
  readEntry,
  sumMoney,
  wireMoney,
} from "../src/lib/operating/basis.ts";
import type { Rate } from "../src/lib/operating/types.ts";

const rate: Rate = {
  version: 1,
  currency: "CNY",
  numerator: 25n,
  denominator: 1n,
  rounding: "half-up",
  validFrom: "2026-10-01T00:00:00+08:00",
  validUntil: "2026-11-01T00:00:00+08:00",
};
const later: Rate = {
  ...rate,
  version: 2,
  validFrom: rate.validUntil!,
  validUntil: null,
  numerator: 30n,
};

test("rateBoundary: 60 actual minutes at 25 minor units, no guessed missing price", () => {
  assert.deepEqual(costOf(60n, rate), {
    value: { currency: "CNY", amountMinor: 1500n },
    gaps: [],
    covered: 1,
    total: 1,
  });
  assert.deepEqual(costOf(60n, null), {
    value: null,
    gaps: ["missing-rate"],
    covered: 0,
    total: 1,
  });
  assert.equal(costOf(0n, rate).value?.amountMinor, 0n);
  assert.equal(costOf(0n, null).value, null);
});

test("rateBoundary: [from, until) uses the work instant, not entry order or server time", () => {
  const rates = [later, rate];
  const before = rateAt(rates, "2026-10-31T15:59:59.999Z");
  const after = rateAt(rates, "2026-10-31T16:00:00Z");
  assert.equal(before?.version, 1);
  assert.equal(after?.version, 2);
  assert.equal(costOf(60n, before).value?.amountMinor, 1500n);
  assert.equal(costOf(60n, after).value?.amountMinor, 1800n);
  assert.equal(rateAt([rate], later.validFrom), null);
  assert.equal(rateAt([rate], "2026-09-01T00:00:00Z"), null);
  assert.equal(rateAt([rate, { ...later, validFrom: rate.validFrom }], rate.validFrom), null);
  assert.throws(() => rateAt([rate], "2026-10-11T10:00:00"));
  assert.throws(() => rateAt([rate], "2026-02-30T00:00:00Z"));
  assert.throws(() => costOf(1n, { ...rate, validUntil: rate.validFrom }));
});

test("rateBoundary: reject invalid units, missing versions and unapproved rounding", () => {
  assert.throws(() => costOf(-1n, null));
  assert.throws(() => costOf(0.5 as unknown as bigint, rate));
  for (const patch of [
    { denominator: 0n },
    { denominator: -1n },
    { numerator: 0n },
    { numerator: -1n },
    { version: 0 },
    { rounding: "default" },
    { currency: "JPY" },
    { validUntil: "bad" },
  ]) {
    assert.throws(() => costOf(60n, { ...rate, ...patch } as Rate));
  }
  assert.equal(costOf(40000000n, rate).value?.amountMinor, 1000000000n);
  assert.throws(() => costOf(40000001n, rate));
});

test("round once per approved group, including fractional prices and exact half ties", () => {
  const half = { ...rate, numerator: 1n, denominator: 2n };
  assert.deepEqual(groupCost([1n, 1n, 1n], half), costOf(3n, half));
  assert.equal(groupCost([1n, 1n], half).value?.amountMinor, 1n);
  assert.equal(costOf(5n, half).value?.amountMinor, 3n);
  const even = { ...half, rounding: "half-even" } as const;
  assert.equal(costOf(5n, even).value?.amountMinor, 2n);
  assert.equal(costOf(7n, even).value?.amountMinor, 4n);
  assert.equal(
    costOf(1n, { ...half, numerator: 9007199254740992n, denominator: 18014398509481985n }).value
      ?.amountMinor,
    0n,
  );
  assert.throws(() => groupCost([5n, -1n], rate));
  assert.throws(() => groupCost([], rate));
});

test("zero budget has no percentage; keep exact signed variance independently of billing", () => {
  assert.deepEqual(minuteVariance(12n, 0n), { minutes: 12n, ratio: null });
  assert.deepEqual(minuteVariance(40n, 60n), {
    minutes: -20n,
    ratio: { numerator: -20n, denominator: 60n },
  });
  assert.throws(() => minuteVariance(0n, -1n));
});

test("positive single entries, explicit currency and decimal-string serialization", () => {
  for (const currency of ["CNY", "USD", "EUR", "GBP", "AED"]) {
    const raw = { currency, amountMinor: "1000000000" };
    assert.deepEqual(wireMoney(readEntry(raw)), raw);
  }
  for (const amountMinor of ["0", "-1", "01", "1000000001", "1.0", "1e2", " 1", 1, 1n]) {
    assert.throws(() => readEntry({ currency: "CNY", amountMinor }));
  }
  assert.throws(() => readEntry({ currency: "JPY", amountMinor: "1" }));
});

test("totals exceed the single-entry ceiling without rounding or currency conversion", () => {
  const amount = { currency: "USD", amountMinor: 1000000000n } as const;
  assert.equal(sumMoney("USD", [amount, amount]).amountMinor, 2000000000n);
  const large = { ...amount, amountMinor: 9007199254740993n };
  assert.equal(wireMoney(sumMoney("USD", [large, amount])).amountMinor, "9007200254740993");
  assert.throws(() => sumMoney("CNY", [amount]));
  assert.throws(() => sumMoney("USD", [{ ...amount, amountMinor: -1n }]));
});

test("finance event identity keeps type, event, purpose and version distinct", () => {
  const source = {
    sourceType: "finance-outflow",
    event: 4,
    purpose: "refund-reversal",
    version: 2,
  };
  assert.deepEqual(parseSource(source), source);
  for (const patch of [
    { sourceType: " " },
    { event: 0 },
    { version: 0 },
    { purpose: "" },
    { event: 2 ** 53 },
    { customer: "extra" },
  ]) {
    assert.throws(() => parseSource({ ...source, ...patch }));
  }
});

test("anchors are exclusive and preserve the full segment and channel period", () => {
  const key = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const segment = { kind: "segment", caseID: 5, itemKey: key, segmentKey: key };
  const period = { kind: "channel-period", channel: "referral", month: "2026-12" };
  for (const anchor of [
    { kind: "inquiry", inquiryID: 1 },
    { kind: "case", caseID: 5 },
    segment,
    period,
  ]) {
    assert.deepEqual(parseAnchor(anchor), anchor);
  }
  for (const invalid of [
    { ...segment, segmentKey: "bad" },
    { ...segment, inquiryID: 1 },
    { kind: "case", caseID: 0 },
    { ...period, month: "2026-13" },
    { kind: "other" },
  ]) {
    assert.throws(() => parseAnchor(invalid));
  }
});

test("absent entries are not evidence of a verified zero subtotal", () => {
  assert.throws(() => sumMoney("CNY", []));
  assert.equal(sumMoney("CNY", [{ currency: "CNY", amountMinor: 0n }]).amountMinor, 0n);
});

import assert from "node:assert/strict";
import test from "node:test";
import { money } from "../src/lib/finance/money.ts";
import { coverage, type Part } from "../src/lib/finance/coverage.ts";
import { dueInstallments, parseTerms } from "../src/lib/finance/terms.ts";

const first = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const second = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const third = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const signedAt = "2026-12-17T12:00:00Z";
const now = "2026-12-18T12:00:00Z";
const tomorrow = "2026-12-19T20:00:00+08:00";
const beforeStart = {
  installmentID: first,
  amountMinor: 60,
  currency: "CNY",
  node: "start",
  deadline: { at: tomorrow },
};
const afterCompletion = {
  installmentID: second,
  amountMinor: 40,
  currency: "CNY",
  node: "completion",
  deadline: { event: "completion-signed", afterSeconds: 3600 },
};
const line = {
  sourceVersion: 1,
  lineId: third,
  currency: "CNY",
  amountMinor: 100,
  direction: "pay-hua",
  purpose: "service",
  payee: { kind: "company" },
  beneficiary: null,
  refundTermsVersion: 1,
  publicNote: "含取消与退款约定",
  prepayment: "required",
  installments: [beforeStart, afterCompletion],
};
const plan = {
  protocol: "finance-terms-v1",
  caseID: 11,
  quoteID: 12,
  quoteRevision: 3,
  contractFingerprint: "a".repeat(64),
  effectiveFingerprint: "b".repeat(64),
  currency: "CNY",
  totalMinor: 100,
  lines: [line],
};
function parseLine(changes: Record<string, unknown>) {
  return parseTerms({ ...plan, lines: [{ ...line, ...changes }] }).lines[0];
}
const full: Part = { A: 100n, R: 0n, H: 0n, S: 0n, J: 0n };

test("money accepts only positive integer minor units within the single-entry limit", () => {
  assert.equal(money(1), 1n);
  assert.equal(money(1_000_000_000), 1_000_000_000n);
  for (const invalid of [
    0,
    -0,
    -1,
    0.1,
    1.5,
    "40",
    1n,
    true,
    null,
    undefined,
    NaN,
    Infinity,
    1_000_000_001,
  ]) {
    assert.throws(() => money(invalid));
  }
});

test("FIN02/04 a refund hold blocks delivery but only a verified refund opens top-up", () => {
  const held = coverage(100n, [{ ...full, H: 30n }]);
  const refund = { ...full, R: 30n };
  const refunded = coverage(100n, [refund]);
  const reduced = coverage(70n, [refund]);
  assert.deepEqual(
    [held.gap, held.topUp, refunded.gap, refunded.topUp, reduced.gap],
    [30n, 0n, 30n, 30n, 0n],
  );
  assert.equal(reduced.topUp, 0n);
  assert.equal(coverage(100n, [refund, { ...full, A: 30n }]).gap, 0n);
  assert.equal(coverage(100n, []).gap, 100n);
  assert.equal(coverage(0n, []).topUp, 0n);
  assert.equal(coverage(50n, [full]).gap, 0n);
  assert.equal(coverage(100n, [full, { ...full, A: 10n }]).topUp, 0n);
});

test("FIN07 refund and remittance share each allocation limit in both orders", () => {
  const collectionAfterHold = coverage(100n, [{ ...full, J: 80n }]);
  assert.equal(collectionAfterHold.free, 20n);
  assert.equal(collectionAfterHold.gap, 0n);
  const sent = coverage(100n, [{ ...full, S: 80n, H: 20n }]);
  assert.deepEqual([sent.gap, sent.topUp, sent.free], [20n, 0n, 0n]);
  assert.equal(coverage(100n, [{ ...full, H: 50n }]).free, 50n);
  for (const part of [
    { ...full, J: 80n, H: 50n },
    { ...full, H: 50n, J: 80n },
    { ...full, R: 20n, S: 81n },
  ]) {
    assert.throws(() => coverage(100n, [full, part]));
  }
  const restricted = coverage(100n, [
    { ...full, H: 10n, S: 20n, J: 10n, retained: 30n, disputed: 20n },
  ]);
  assert.deepEqual([restricted.free, restricted.transferable], [60n, 10n]);
  assert.throws(() => coverage(100n, [{ ...full, J: 20n, retained: 40n, disputed: 41n }]));
});

test("coverage rejects corrupt or negative components before aggregation", () => {
  for (const invalid of [-1n, 1_000_000_001n, 1 as unknown as bigint]) {
    assert.throws(() => coverage(invalid, []));
    for (const key of ["A", "R", "H", "S", "J", "retained", "disputed"]) {
      assert.throws(() => coverage(100n, [{ ...full, [key]: invalid }]));
    }
  }
  assert.throws(() => coverage(100n, [{ ...full, R: 40n, H: 61n }]));
  assert.throws(() => coverage(100n, new Array<Part>(1)));
  assert.equal(
    coverage(1n, Array<Part>(4).fill({ ...full, A: 1_000_000_000n })).free,
    4_000_000_000n,
  );
});

test("terms canonicalize frozen roots, identifiers and zoned instants without mutating input", () => {
  const parsed = parseLine({ lineId: third.toUpperCase() });
  assert.equal(parsed.lineId, third);
  assert.deepEqual(parsed.installments[0].deadline, { at: "2026-12-19T12:00:00.000Z" });
  assert.deepEqual(parseTerms(JSON.parse(JSON.stringify(parseTerms(plan)))), parseTerms(plan));
  assert.equal(beforeStart.deadline.at, tomorrow);
  for (const currency of ["CNY", "USD", "EUR", "GBP", "AED"]) {
    const installments = line.installments.map((i) => ({ ...i, currency }));
    assert.equal(
      parseTerms({ ...plan, currency, lines: [{ ...line, currency, installments }] }).currency,
      currency,
    );
  }
  for (const change of [
    { protocol: "v2" },
    { caseID: 0 },
    { quoteID: "1" },
    { quoteRevision: 0 },
    { contractFingerprint: "?" },
    { effectiveFingerprint: "?" },
    { gap: 0 },
    { lines: [] },
  ]) {
    assert.throws(() => parseTerms({ ...plan, ...change }));
  }
});

test("terms reconcile per line before totaling, without currency mixing or duplicate keys", () => {
  const sibling = {
    ...line,
    lineId: first,
    amountMinor: 50,
    installments: [{ ...beforeStart, amountMinor: 50, installmentID: third }],
  };
  const both = { ...plan, totalMinor: 150, lines: [line, sibling] };
  assert.equal(parseTerms(both).totalMinor, 150);
  assert.throws(() => parseTerms({ ...both, totalMinor: 149 }));
  assert.throws(() =>
    parseTerms({
      ...both,
      lines: [
        { ...line, amountMinor: 99 },
        { ...sibling, amountMinor: 51 },
      ],
    }),
  );
  assert.throws(() =>
    parseTerms({ ...both, lines: [line, { ...sibling, lineId: third.toUpperCase() }] }),
  );
  assert.throws(() =>
    parseTerms({
      ...both,
      lines: [line, { ...sibling, installments: [{ ...beforeStart, amountMinor: 50 }] }],
    }),
  );
  for (const change of [
    { currency: "EUR" },
    { sourceVersion: 0 },
    { amountMinor: "100" },
    { installments: new Array(1) },
  ]) {
    assert.throws(() => parseLine(change));
  }
  for (const change of [
    { currency: "USD" },
    { installmentID: second.toUpperCase() },
    { amountMinor: 59 },
    { amountMinor: 60.5 },
    { amountMinor: "60" },
    { amountMinor: 0 },
  ]) {
    assert.throws(() =>
      parseLine({ installments: [{ ...beforeStart, ...change }, afterCompletion] }),
    );
  }
  const huge = {
    ...line,
    amountMinor: 1_000_000_000,
    installments: [{ ...beforeStart, amountMinor: 1_000_000_000 }],
  };
  assert.throws(() => parseTerms({ ...plan, totalMinor: 1_000_000_050, lines: [huge, sibling] }));
});

test("purpose binds collection beneficiary, direct payee and separate deposit", () => {
  const provider = { kind: "provider", id: 7 };
  const collect = {
    direction: "hua-collects-for-third-party",
    purpose: "collection",
    beneficiary: provider,
  };
  const direct = { direction: "pay-third-party", purpose: "direct", payee: provider };
  assert.equal(parseLine(collect).beneficiary?.id, 7);
  assert.equal(parseLine(direct).payee.kind, "provider");
  assert.equal(parseLine({ purpose: "deposit" }).purpose, "deposit");
  for (const change of [
    { ...collect, beneficiary: null },
    { ...collect, payee: provider },
    { ...direct, beneficiary: provider },
    { ...direct, purpose: "service" },
    { purpose: "direct" },
    { payee: { kind: "staff", id: 1 } },
    { publicNote: " " },
    { refundTermsVersion: 0 },
  ]) {
    assert.throws(() => parseLine(change));
  }
});

test("zero price and a signed waiver remain distinct from a missing or zero installment", () => {
  const zero = { ...line, amountMinor: 0, prepayment: "zero-price", installments: [] };
  const zeroPlan = { ...plan, totalMinor: 0, lines: [zero] };
  assert.equal(parseTerms(zeroPlan).lines[0].installments.length, 0);
  for (const change of [
    { prepayment: "waived" },
    { amountMinor: -0 },
    { installments: [{ ...beforeStart, amountMinor: 0 }] },
  ]) {
    assert.throws(() => parseTerms({ ...zeroPlan, lines: [{ ...zero, ...change }] }));
  }
  const installments = [{ ...afterCompletion, amountMinor: 100 }];
  assert.equal(parseLine({ installments, prepayment: "waived" }).amountMinor, 100);
  assert.throws(() => parseLine({ installments }));
  assert.throws(() => parseLine({ prepayment: "waived" }));
  assert.throws(() => parseLine({ prepayment: "zero-price" }));
});

test("FIN04 earlier of node and cutoff, including early starts and repeated work checks", () => {
  const beforeSchedule = {
    ...beforeStart,
    installmentID: third,
    amountMinor: 20,
    node: "schedule",
  };
  const terms = parseLine({
    installments: [beforeSchedule, { ...beforeStart, amountMinor: 40 }, afterCompletion],
  });
  const at = { now, signedAt };
  const amounts = (node: "schedule" | "start" | "work", time = now) =>
    dueInstallments(terms, { ...at, node, now: time }).map((i) => i.amountMinor);
  assert.deepEqual(amounts("schedule"), [20]);
  assert.deepEqual(amounts("start"), [20, 40]);
  assert.deepEqual(amounts("work"), [20, 40]);
  assert.deepEqual(amounts("schedule", tomorrow), [20, 40]);
  assert.deepEqual(amounts("start", tomorrow), [20, 40]);
  const anchored = parseLine({
    installments: [
      { ...beforeStart, deadline: { event: "terms-signed", afterSeconds: 86400 } },
      afterCompletion,
    ],
  });
  assert.equal(dueInstallments(anchored, { ...at, node: "schedule" }).length, 1);
  assert.equal(dueInstallments(anchored, { ...at, node: "schedule", now: signedAt }).length, 0);
});

test("completion requires signed evidence plus the full agreed term", () => {
  const terms = parseLine({});
  const at = { now, signedAt, node: "completion", completedAt: now } as const;
  assert.equal(dueInstallments(terms, at).length, 1);
  assert.equal(dueInstallments(terms, { ...at, now: "2026-12-18T13:00:00Z" }).length, 2);
  for (const change of [
    { completedAt: undefined },
    { completedAt: tomorrow },
    { completedAt: "2020-01-01T00:00Z" },
    { now: "2026-12-18T13:00" },
    { signedAt: tomorrow },
  ]) {
    assert.throws(() => dueInstallments(terms, { ...at, ...change }));
  }
});

test("ambiguous or impossible deadlines and extra amounts are rejected", () => {
  for (const deadline of [
    { at: "2026-12-19T20:00" },
    { at: "2026-02-29T02:00Z" },
    { event: "unknown", afterSeconds: 0 },
    { event: "completion-signed", afterSeconds: 0 },
    { event: "terms-signed", afterSeconds: -1 },
    { event: "terms-signed", afterSeconds: 0.5 },
    { at: now, event: "terms-signed", afterSeconds: 1 },
  ]) {
    assert.throws(() =>
      parseLine({ installments: [{ ...beforeStart, deadline }, afterCompletion] }),
    );
  }
  for (const deadline of [
    { at: tomorrow },
    { event: "terms-signed", afterSeconds: 0 },
    { ...afterCompletion.deadline, at: tomorrow },
  ]) {
    assert.throws(() =>
      parseLine({ installments: [beforeStart, { ...afterCompletion, deadline }] }),
    );
  }
  assert.throws(() => parseLine({ installments: [{ ...beforeStart, topUp: 0 }, afterCompletion] }));
});

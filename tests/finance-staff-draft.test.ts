import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { makeRow, checkedDraft, type Basis } from "../src/components/finance/draft.ts";
const basis = (amountMinor: number): Basis => ({
  clientLineKey: randomUUID(),
  currency: "CNY",
  amountMinor,
  direction: "pay-hua",
  payee: { kind: "company" },
  beneficiary: null,
});
test("30 item payment plan preserves exact source order and requires a new decision after repricing", () => {
  const fees = Array.from({ length: 30 }, (_, i) => basis(i * 100));
  const rows = fees.map((b) => ({ ...makeRow(b), publicNote: "客户已知退改约定" }));
  assert.equal(checkedDraft(4, fees, rows).lines.length, 30);
  assert.equal(rows[0].prepayment, "zero-price");
  assert.equal(rows[0].installments.length, 0);
  assert.notDeepEqual(makeRow(fees[1]).installments, rows[1].installments);
  assert.throws(() => checkedDraft(4, [...fees, basis(0)], [...rows, rows[0]]));
  assert.throws(() => checkedDraft(4, fees, rows.slice().reverse()));
  assert.throws(() => checkedDraft(4, [{ ...fees[0], amountMinor: 100 }, ...fees.slice(1)], rows));
  assert.throws(() =>
    checkedDraft(4, fees, [...rows.slice(0, 29), { ...rows[29], prepayment: "waived" }]),
  );
});
test("beneficiary, payee, positive installments, and exact total are not interchangeable", () => {
  const b: Basis = {
    ...basis(1200),
    direction: "hua-collects-for-third-party",
    beneficiary: { kind: "provider", id: 12 },
  };
  const r = { ...makeRow(b), publicNote: "退改条款" };
  assert.equal(checkedDraft(0, [b], [r]).lines[0].purpose, "collection");
  assert.throws(() => checkedDraft(0, [b], [{ ...r, beneficiary: { kind: "provider", id: 2 } }]));
  assert.throws(() => checkedDraft(0, [b], [{ ...r, installments: [] }]));
  assert.throws(() =>
    checkedDraft(0, [b], [{ ...r, installments: [...r.installments, ...r.installments] }]),
  );
});

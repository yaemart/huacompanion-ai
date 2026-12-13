import assert from "node:assert/strict";
import test from "node:test";
import {
  newPricing,
  priceForPreview,
  lineTotal,
} from "../src/components/business/quote-v3/copy-pricing.ts";

const edited = {
  ...newPricing(42),
  adjusted: true,
  amount: "17.09",
  reason: "内部说明",
  note: "公开说明",
  conditions: "实际窗口",
};

test("a fixed baseline, explicit zero, and decimal cents produce exact public line amounts", () => {
  assert.deepEqual(priceForPreview("fixed", 10000, newPricing(42), "2"), {
    unit: 10000,
    total: 20000,
  });
  assert.deepEqual(priceForPreview("fixed", 10000, edited, "3"), { unit: 1709, total: 5127 });
  assert.deepEqual(priceForPreview("from", 10000, { ...edited, amount: "0" }, "1"), {
    unit: 0,
    total: 0,
  });
  for (const invalid of ["", "0.009", "-1", "1e2", "1000000.01", "1,00"]) {
    assert.equal(
      priceForPreview("fixed", 10000, { ...edited, amount: invalid }, "2"),
      null,
      invalid,
    );
  }
});
test("a from price needs an actual agreed price, customer conditions and separate reasons", () => {
  assert.equal(priceForPreview("from", 10000, newPricing(42), "2"), null);
  for (const key of ["reason", "note", "conditions"] as const)
    assert.equal(priceForPreview("from", 10000, { ...edited, [key]: "\u200b" }, "2"), null);
  assert.deepEqual(priceForPreview("from", 10000, { ...edited, amount: "100.00" }, "2"), {
    unit: 10000,
    total: 20000,
  });
});
test("unresolved or oversized quantities and private costs cannot produce a numerical subtotal", () => {
  for (const qty of ["", "0", "1e1", "2.5", "10001"]) assert.equal(lineTotal(42, qty), null);
  assert.equal(lineTotal(null, "2"), null);
  assert.equal(lineTotal(0, "2"), 0);
  assert.equal(lineTotal(100000000, "10"), 1000000000);
  assert.equal(lineTotal(100000000, "11"), null);
});

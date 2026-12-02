import assert from "node:assert/strict";
import test from "node:test";
const target = {
  customerID: 4,
  caseID: 8,
  quoteID: 12,
  expectedQuoteUpdatedAt: "2026-12-02T00:00:00.000Z",
};
const key = "11111111-1111-4111-8111-111111111111";
test("confirmation body is strictly bound to original customer quote version and UUID", async () => {
  const m = await import("../src/components/customer/quote-confirm-draft.ts");
  const d = m.quoteConfirmDraft(target, key);
  assert.equal(
    d.body,
    '{"action":"confirm","quote":12,"key":"11111111-1111-4111-8111-111111111111","expectedCustomerID":4,"expectedQuoteUpdatedAt":"2026-12-02T00:00:00.000Z"}',
  );
  assert.equal(m.restoreQuoteConfirmDraft(JSON.stringify(d))?.body, d.body);
  for (const change of [
    { customerID: 7 },
    { caseID: 0 },
    { quoteID: 9 },
    { key: "bad" },
    { expectedQuoteUpdatedAt: "2026-12-02" },
    { extra: true },
    { state: "editing" },
  ])
    assert.equal(m.restoreQuoteConfirmDraft(JSON.stringify({ ...d, ...change })), undefined);
  assert.equal(m.restoreQuoteConfirmDraft("x".repeat(2049)), undefined);
});
test("pending reload becomes unknown and metadata cannot turn into a different operation", async () => {
  const m = await import("../src/components/customer/quote-confirm-draft.ts");
  const d = m.quoteConfirmDraft(target, key);
  assert.equal(m.restoreQuoteConfirmDraft(JSON.stringify(d))?.state, "unknown");
  for (const field of ["quote", "key", "expectedCustomerID", "expectedQuoteUpdatedAt"] as const) {
    const b = JSON.parse(d.body);
    b[field] = "wrong";
    assert.equal(
      m.restoreQuoteConfirmDraft(JSON.stringify({ ...d, body: JSON.stringify(b) })),
      undefined,
    );
  }
});
test("only exact case and quote receipt or genuine duplicate can clear original intent", async () => {
  const m = await import("../src/components/customer/quote-confirm-draft.ts");
  const d = m.quoteConfirmDraft(target, key);
  for (const r of [
    { case: 8, quote: 12 },
    { case: 8, quote: 12, duplicate: true },
  ])
    assert.equal(m.quoteConfirmReceipt(r, d), true);
  for (const r of [
    { case: 9, quote: 12 },
    { case: 8, quote: 13 },
    { case: "8", quote: 12 },
    { case: 8, quote: 12, duplicate: false },
    { case: 8, quote: 12, extra: true },
    null,
  ])
    assert.equal(m.quoteConfirmReceipt(r, d), false);
});
test("cache and creation reject coercible non-string keys/states and valid-ID case drift", async () => {
  const m = await import("../src/components/customer/quote-confirm-draft.ts"),
    d = m.quoteConfirmDraft(target, key);
  assert.throws(() => m.quoteConfirmDraft(target, [key] as unknown as string));
  assert.equal(m.restoreQuoteConfirmDraft(JSON.stringify({ ...d, state: ["unknown"] })), undefined);
  assert.equal(m.restoreQuoteConfirmDraft(JSON.stringify({ ...d, caseID: 9 })), undefined);
});

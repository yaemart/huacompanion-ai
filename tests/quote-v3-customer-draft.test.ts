import assert from "node:assert/strict";
import test from "node:test";
import { parseQuoteV3Confirm } from "../src/lib/quote-v3-protocol.ts";
import {
  quoteV3CustomerDraft,
  restoreQuoteV3CustomerDraft,
} from "../src/components/customer/quote-v3/draft.ts";
const target = {
  sessionBinding: "a".repeat(64),
  customerID: 4,
  caseID: 8,
  quoteID: 12,
  expectedQuoteUpdatedAt: "2026-12-14T00:00:00.001Z",
  expectedQuoteFingerprint: "ab".repeat(32),
};
const key = "11111111-1111-4111-8111-111111111111";
for (const track of [undefined, "legacy"] as const)
  test("format 3 keeps the exact B02 body and original version on " + (track ?? "scoped"), () => {
    const d = quoteV3CustomerDraft({ ...target, ...(track && { track }) }, key);
    const body = JSON.parse(d.body);
    assert.deepEqual(parseQuoteV3Confirm(body), body);
    assert.equal(Object.keys(body).length, track ? 8 : 7);
    assert.equal(body.expectedQuoteFingerprint, target.expectedQuoteFingerprint);
    assert.equal(body.expectedQuoteUpdatedAt, target.expectedQuoteUpdatedAt);
    assert.equal(body.key, key);
    const restore = (patch: object) =>
      restoreQuoteV3CustomerDraft(JSON.stringify({ ...d, ...patch }));
    assert.deepEqual(restore({}), { ...d, state: "unknown" });
    for (const patch of [
      { caseID: 9 },
      { sessionBinding: "b".repeat(64) },
      { customerID: 3 },
      { quoteID: 7 },
      { key: crypto.randomUUID() },
      { body: d.body.replace(target.expectedQuoteFingerprint, "0".repeat(64)) },
      { confirmationVersion: 1 },
      { expectedQuoteUpdatedAt: "2026-12-14T00:00:00.002Z" },
      { state: "idle" },
      { revision: -1 },
      { extra: true },
      { body: JSON.stringify({ ...body, price: 0 }) },
    ])
      assert.equal(restore(patch), undefined);
    assert.throws(() => quoteV3CustomerDraft({ ...target, expectedQuoteFingerprint: "bad" }, key));
    assert.throws(() =>
      quoteV3CustomerDraft({ ...target, expectedQuoteUpdatedAt: "0000-01-01T00:00:00.000Z" }, key),
    );
  });
test("joint draft binds both approvals, preserves explicit consent and rejects legacy downgrade", () => {
  const joint = { jointDigest: "c".repeat(64), envelopeDigest: "d".repeat(64) };
  const d = quoteV3CustomerDraft({ ...target, joint }, key);
  const body = JSON.parse(d.body);
  assert.equal(body.agree, true);
  assert.equal(body.confirmationVersion, 3);
  assert.deepEqual(parseQuoteV3Confirm(body), body);
  const restore = (patch: object) =>
    restoreQuoteV3CustomerDraft(JSON.stringify({ ...d, ...patch }));
  assert.deepEqual(restore({}), { ...d, state: "unknown" });
  for (const patch of [
    { confirmationVersion: 2 },
    { joint: undefined },
    { track: "legacy" },
    { joint: { ...joint, extra: true } },
    { joint: { ...joint, envelopeDigest: "e".repeat(64) } },
    { body: JSON.stringify({ ...body, agree: false }) },
  ]) {
    assert.equal(restore(patch), undefined);
  }
  assert.throws(() => quoteV3CustomerDraft({ ...target, joint, track: "legacy" }, key));
});

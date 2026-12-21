import test from "node:test";
import assert from "node:assert/strict";
import { handoffMessage, recoverMessage } from "../src/lib/support-recovery.ts";
import { requestsHumanSupport } from "../src/lib/support-handoff.ts";
test("recovery preserves a retry key without accepting unbounded or malformed data", () => {
  const draft = { key: "12345678-1234-4234-a234-123456789012", text: "Need help" };
  assert.deepEqual(recoverMessage(JSON.stringify(draft)), draft);
  assert.equal(recoverMessage("{bad"), null);
  assert.equal(recoverMessage(JSON.stringify({ ...draft, text: "x".repeat(4001) })), null);
  assert.equal(recoverMessage(JSON.stringify({ ...draft, key: "bad" })), null);
});

test("reviewed mobile requests use the real human route without replacing customer text", () => {
  for (const locale of ["en", "zh"] as const) {
    const message = handoffMessage(locale, "  My second arrival is now on Friday. ");
    assert.ok(requestsHumanSupport(message));
    assert.ok(message.endsWith("\nMy second arrival is now on Friday."));
    assert.equal(handoffMessage(locale, "   "), "");
    assert.ok(handoffMessage(locale, "A".repeat(4000)).length > 4000);
  }
});

test("recovery preserves the confirmed handoff language and key across a reload", () => {
  const draft = { key: "12345678-1234-4234-a234-123456789012", text: "Delay", handoff: "zh" };
  assert.deepEqual(recoverMessage(JSON.stringify(draft)), draft);
  assert.equal(recoverMessage(JSON.stringify({ ...draft, handoff: "invalid" })), null);
});

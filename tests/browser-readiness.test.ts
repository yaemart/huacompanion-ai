import assert from "node:assert/strict";
import test from "node:test";
import { debuggerPort, verifyReadyAccount } from "./helpers/browser-readiness.ts";
test("Chromium port publication must be complete and cannot fall back to HTTP80", () => {
  for (const raw of [
    "",
    "12345",
    "12345\n",
    "\n/devtools/browser/a",
    "80\n/devtools/browser/a",
    "65536\n/devtools/browser/a",
    "1e4\n/devtools/browser/a",
  ])
    assert.equal(debuggerPort(raw), undefined, raw);
  assert.equal(debuggerPort("43123\n/devtools/browser/a"), 43123);
});
test("account verification waits for interactive input and enabled submit without replaying clicks", async () => {
  const calls: string[] = [];
  let stage = 0;
  const d = {
    evaluate: async () => {
      calls.push("check" + stage);
      return true;
    },
    until: async (check: () => Promise<boolean>) => {
      calls.push("wait" + stage);
      assert.equal(await check(), true);
    },
    input: async () => {
      assert.ok(calls.includes("wait0"), "input must wait until inert/disabled cleared");
      calls.push("input");
      stage = 1;
    },
    click: async () => {
      assert.ok(calls.includes("wait1"), "lookup must wait until enabled");
      calls.push("click");
      stage = 2;
    },
    text: async () => "expected-marker",
  };
  await verifyReadyAccount(d, "fictional@example.invalid", "expected-marker");
  assert.deepEqual(
    calls.filter((c) => c === "input" || c === "click"),
    ["input", "click"],
  );
  assert.ok(calls.includes("wait2"));
});
test("portal submit waits for a remounted enabled control without dereferencing null", async () => {
  const { portalSubmitReady } = await import("./helpers/browser-readiness.ts");
  const ready = new Function("document", "return " + portalSubmitReady);
  for (const control of [null, { disabled: true }])
    assert.equal(ready({ querySelector: () => control }), false);
  assert.equal(ready({ querySelector: () => ({ disabled: false }) }), true);
});
test("grant checkpoint waits for persisted unknown after response headers arrive", async () => {
  const { waitUnknownRecovery } = await import("./helpers/browser-readiness.ts");
  let stage = 0,
    samples = 0;
  await waitUnknownRecovery({
    record: async () => {
      samples++;
      return [null, { state: "pending" }, { state: "unknown" }][stage];
    },
    until: async (check) => {
      assert.equal(await check(), false);
      stage = 1;
      assert.equal(await check(), false);
      stage = 2;
      assert.equal(await check(), true);
    },
  });
  assert.equal(samples, 3);
});

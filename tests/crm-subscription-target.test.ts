import assert from "node:assert/strict";
import test from "node:test";
import { isCrmSubscriptionTarget } from "./helpers/crm-subscription-target.ts";
test("subscription CRM opt-in retains strict random-name, loopback, role and connection guard", () => {
  const env = { ...process.env };
  const url =
    "postgresql://crm_owner:fictional@127.0.0.1:55443/hua_subscriptions_" + "a".repeat(32);
  try {
    delete process.env.HUA_CRM_ISOLATED;
    assert.equal(isCrmSubscriptionTarget(new URL(url)), false);
    process.env.HUA_CRM_ISOLATED = "true";
    assert.equal(isCrmSubscriptionTarget(new URL(url)), true);
    for (const altered of [
      url.replace("127.0.0.1", "example.invalid"),
      url.replace("55443", "55442"),
      url.replace("crm_owner", "hua_demo"),
      url + "?options=unsafe",
    ])
      assert.throws(() => isCrmSubscriptionTarget(new URL(altered)));
    assert.equal(
      isCrmSubscriptionTarget(
        new URL(url.replace("hua_subscriptions_" + "a".repeat(32), "hua_companion")),
      ),
      false,
    );
    process.env.PGOPTIONS = "unsafe";
    assert.throws(() => isCrmSubscriptionTarget(new URL(url)));
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
  }
});

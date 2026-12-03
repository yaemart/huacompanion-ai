import assert from "node:assert/strict";
import test from "node:test";
import {
  assertRestoreRunner,
  preAccessMigrations,
} from "../scripts/lib/customer-access-restore.mjs";
const boundary = "20261129_100000_customer_business_access";
test("old snapshot selects only migrations before A1 without mutating registry", () => {
  const all = [
    { name: "20261128_190000_crm_followup_cutover" },
    { name: boundary },
    { name: "20261129_110000_customer_notification_targets" },
  ];
  assert.deepEqual(preAccessMigrations(all), [{ name: "20261128_190000_crm_followup_cutover" }]);
  assert.equal(all.length, 3);
});
for (const names of [
  [],
  [boundary],
  ["20261128_190000_before"],
  ["20261128_190000_before", boundary, boundary],
  ["20261128_190000_later", "20261128_090000_earlier", boundary],
  ["not-a-migration", boundary],
])
  test(
    "old snapshot rejects absent, empty, duplicate or unordered migration boundary: " +
      names.join(","),
    () => {
      assert.throws(
        () => preAccessMigrations(names.map((name) => ({ name }))),
        /migration boundary/i,
      );
    },
  );
test("restore parent identity is mandatory before any filesystem or connection use", async () => {
  const keys = ["DATABASE_URL", "HUA_CRM_ISOLATED", "HUA_CRM_RESTORE_RUN_ID"] as const;
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    process.env.DATABASE_URL =
      "postgresql://crm_owner:fictional@127.0.0.1:55443/hua_crm_test_" + "a".repeat(32);
    process.env.HUA_CRM_ISOLATED = "false";
    process.env.HUA_CRM_RESTORE_RUN_ID = "a".repeat(32);
    await assert.rejects(assertRestoreRunner, /Parent restore runner/);
    process.env.HUA_CRM_ISOLATED = "true";
    delete process.env.HUA_CRM_RESTORE_RUN_ID;
    await assert.rejects(assertRestoreRunner, /Parent restore runner/);
    process.env.HUA_CRM_RESTORE_RUN_ID = "forged";
    await assert.rejects(assertRestoreRunner, /Parent restore runner/);
  } finally {
    for (const k of keys)
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
  }
});

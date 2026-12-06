import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

const release = await import("../src/server/catalog/maintenance-release.ts");

test("catalog maintenance runner environment requires its exact random CRM target", () => {
  assert.equal(typeof release.catalogMaintenanceEnvironmentMatches, "function");
  const runID = randomUUID().replaceAll("-", "");
  const database = "hua_crm_test_" + runID;
  const target = `postgresql://crm_owner:secret@127.0.0.1:55443/${database}`;
  const env = {
    APP_ENV: "local",
    APP_URL: "http://127.0.0.1:3201",
    HUA_CRM_ISOLATED: "true",
    HUA_DEMO_SCHEMA_PUSH: "false",
    HUA_CATALOG_MAINTENANCE_ACCEPTANCE: "true",
    HUA_CATALOG_MAINTENANCE_RUN_ID: runID,
    HUA_CATALOG_MAINTENANCE_SOURCE_DB: database,
  };
  const matches = release.catalogMaintenanceEnvironmentMatches;
  assert.equal(matches(env, target), true);
  for (const [key, value] of [
    ["APP_ENV", "production"],
    ["APP_URL", "https://example.invalid"],
    ["HUA_CRM_ISOLATED", "false"],
    ["HUA_DEMO_SCHEMA_PUSH", "true"],
    ["HUA_CATALOG_MAINTENANCE_ACCEPTANCE", "false"],
    ["HUA_CATALOG_MAINTENANCE_RUN_ID", "forged"],
    ["HUA_CATALOG_MAINTENANCE_SOURCE_DB", "personal"],
  ]) {
    assert.equal(matches({ ...env, [key]: value }, target), false, key);
  }
  for (const wrongTarget of [
    `postgresql://crm_owner:secret@127.0.0.1:55438/${database}`,
    `postgresql://user:secret@127.0.0.1:5432/${database}`,
    `postgresql://crm_owner:secret@localhost:55443/${database}`,
    `postgresql://crm_owner:secret@127.0.0.1:55443/real_business`,
  ])
    assert.equal(matches(env, wrongTarget), false, wrongTarget);
  assert.equal(matches({}, target), false, "ordinary runtime remains closed");
});

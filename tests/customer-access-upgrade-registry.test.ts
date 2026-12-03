import assert from "node:assert/strict";
import test from "node:test";
import { verifyMigrationRegistry } from "../scripts/lib/customer-access-restore.mjs";
const names = ["20261128_190000_old", "20261129_100000_customer_business_access"];
test("migration registry must match independently discovered deployment files", () => {
  assert.doesNotThrow(() =>
    verifyMigrationRegistry(
      names.map((name) => ({ name })),
      ["index.ts", "ignored.json", ...names.map((name) => name + ".ts")],
    ),
  );
});
for (const files of [
  [names[1] + ".ts"],
  [...names.map((name) => name + ".ts"), "20261128_200000_unregistered.ts"],
  [...names.map((name) => name + ".ts"), names[0] + ".js"],
])
  test(
    "registry cannot silently omit or duplicate executable deployment migrations: " +
      files.join(","),
    () => {
      assert.throws(
        () =>
          verifyMigrationRegistry(
            names.map((name) => ({ name })),
            files,
          ),
        /migration registry/i,
      );
    },
  );

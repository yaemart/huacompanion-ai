import assert from "node:assert/strict";
import { test } from "node:test";
import { customerAccessReleased } from "../src/server/customer/access-release.ts";

test("ordinary and hosted processes cannot release customer access with one flag", async () => {
  const keys = ["APP_ENV", "HUA_CRM_ACCEPTANCE", "HUA_CRM_ISOLATED"];
  const previous = keys.map((k) => process.env[k]);
  try {
    for (const environment of [undefined, "local", "trial", "production"]) {
      if (environment === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = environment;
      process.env.HUA_CRM_ACCEPTANCE = "true";
      delete process.env.HUA_CRM_ISOLATED;
      assert.equal(await customerAccessReleased(), false);
    }
  } finally {
    keys.forEach((k, i) => {
      if (previous[i] === undefined) delete process.env[k];
      else process.env[k] = previous[i];
    });
  }
});

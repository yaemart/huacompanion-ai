import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { NotFound } from "payload";
import { CrmError } from "../src/lib/crm.ts";
import { staffFormMessage, StaffFormError } from "../src/lib/staff-form-feedback.ts";
import { loadPortalModule } from "./helpers/portal-memory.ts";

const nativeRequire = createRequire(import.meta.url);
const { ContentError } = loadPortalModule("src/server/content/error.ts", () => ({
  StaffFormError,
}));
const errors = loadPortalModule("src/server/customer/business-projection.ts", (name) => {
  if (name.endsWith("/crm")) return { CrmError };
  if (name.endsWith("/customer-access")) return nativeRequire("../src/lib/customer-access.ts");
  if (name.endsWith("/content/service")) return { ContentError };
  return {};
});
const content = loadPortalModule("src/server/content/auth.ts", (name) => {
  if (name.endsWith("/staff-form-feedback")) return { staffFormMessage };
  if (name === "./service") return { ContentError };
  return {};
});
for (const [name, error, expected] of [
  ["locked session expired", new CrmError("safe expired", 401), 401],
  ["locked role lost", new CrmError("safe role", 403), 403],
  ["scoped missing", new NotFound(), 404],
  ["broken contract", new ContentError("safe unavailable", 503), 503],
  [
    "unexpected database failure",
    Object.assign(new Error("PRIVATE_SQL_SECRET"), { status: 404 }),
    503,
  ],
] as const) {
  test("actual employee GET safely preserves " + name, async () => {
    let authentications = 0;
    const actor = { id: 1 };
    const route = loadPortalModule("src/app/(frontend)/api/business/route.ts", (dependency) => {
      if (dependency === "payload") return { NotFound };
      if (dependency.endsWith("/support/auth"))
        return {
          supportPayload: async () => ({}),
          supportAuth: async () => {
            authentications++;
            return { p: {}, user: actor };
          },
        };
      if (dependency.endsWith("/crm/access"))
        return {
          authenticateCrm: async () => {
            authentications++;
            return actor;
          },
        };
      if (dependency.endsWith("/content/auth")) return content;
      if (dependency.endsWith("/content/error")) return { ContentError };
      if (dependency.endsWith("/lib/crm")) return { CrmError };
      if (dependency.endsWith("/customer/business-projection")) return errors;
      if (dependency.endsWith("/business/service"))
        return {
          businessRead: async () => {
            throw error;
          },
        };
      throw new Error("Unexpected dependency: " + dependency);
    });
    const response = await route.GET(new Request("http://example.invalid/api/business?id=17"));
    assert.equal(response.status, expected);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(JSON.stringify(await response.json()), /PRIVATE_SQL_SECRET/);
    assert.equal(authentications, 1, "GET performs one native authentication");
  });
}

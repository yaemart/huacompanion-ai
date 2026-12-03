import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { trialAccess } from "../src/lib/trial-access.ts";
import { isLocale } from "../src/lib/locales.ts";

const { NextRequest, NextResponse } = createRequire(import.meta.url)("next/server");
const controls = JSON.parse(
  readFileSync("docs/planning/restricted-trial-readiness/closed-controls.json", "utf8"),
);
const code = ts.transpileModule(readFileSync("src/proxy.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
function proxy(overrides: Record<string, string>) {
  const env = {
    TRIAL_ACCESS_USER: "fictional_review",
    TRIAL_ACCESS_PASSWORD: "fictional-only-strong-password-32-characters",
    SUBSCRIPTIONS_ENABLED: "true",
    SUBSCRIPTION_REQUESTS_ENABLED: "true",
    SUBSCRIPTION_MAIL_LINKS_VERIFIED: "true",
    ...overrides,
  };
  const exports = {} as { proxy(r: InstanceType<typeof NextRequest>): Response };
  const modules: Record<string, unknown> = {
    "./lib/trial-access": { trialAccess: (auth: string | null) => trialAccess(auth, env) },
    "./lib/locales": { isLocale },
    "next/server": { NextResponse },
    "./lib/seo": { indexingAllowed: () => false, privateSearchPath: () => true },
  };
  runInNewContext(code, {
    exports,
    process: { env },
    require: (name: string) => {
      assert.ok(name in modules);
      return modules[name];
    },
  });
  return exports.proxy;
}
for (const [path, method] of [
  ["/email-subscription", "GET"],
  ["/email-subscription", "HEAD"],
  ["/email-subscription", "POST"],
  ["/api/subscriptions/one-click", "POST"],
]) {
  test(`audit closed controls override reused target subscription bypass: ${method} ${path}`, () => {
    const request = new NextRequest("https://fictional.example.invalid" + path, { method });
    assert.equal(
      proxy({ APP_ENV: "trial", TRIAL_ACCESS_REQUIRED: "true" })(request).status,
      200,
      "positive control reproduces existing exception",
    );
    const response = proxy(controls)(request);
    assert.equal(response.status, 401);
    assert.match(response.headers.get("cache-control")!, /no-store/);
    assert.match(response.headers.get("x-robots-tag")!, /noindex/);
  });
}

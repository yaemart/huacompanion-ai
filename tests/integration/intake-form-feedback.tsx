import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InquiryForm } from "../../src/components/InquiryForm";
import { InquiryReceipt } from "../../src/components/InquiryReceipt";

// Wrong trial/local copy must fail on the rendered component, not a source-string check.
const fixture = {
  APP_ENV: "ci",
  INTAKE_ENABLED: "false",
  NEXT_PUBLIC_FORM_MODE: "trial",
  DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused_intake_feedback",
  PAYLOAD_SECRET: "fixture-only-not-a-real-secret-at-least-32",
  APP_URL: "http://127.0.0.1:1",
  DOTENV_CONFIG_PATH: "/dev/null",
};
const previous = Object.fromEntries(Object.keys(fixture).map((key) => [key, process.env[key]]));
try {
  Object.assign(process.env, fixture);
  const { POST } = await import("../../src/app/(frontend)/api/intake/route");
  for (const mode of ["local", "trial"]) {
    process.env.NEXT_PUBLIC_FORM_MODE = mode;
    for (const locale of ["en", "zh"] as const) {
      for (const kind of ["request", "apply"] as const) {
        const html = renderToStaticMarkup(<InquiryForm locale={locale} kind={kind} />);
        assert.doesNotMatch(html, /LOCAL TESTING|local test database|本地测试数据库/);
        assert.match(html, locale === "zh" ? /仅(?:使)?用虚构资料/ : /fictional details only/);
        assert.match(
          html,
          locale === "zh"
            ? /启用提交|取决于测试环境设置/
            : /submissions are enabled|controlled by this test environment/,
        );
      }
      const receipt = renderToStaticMarkup(
        <InquiryReceipt locale={locale} kind="request" reference="HC-Q-FICTIONAL" />,
      );
      assert.doesNotMatch(receipt, /local test database|本地测试数据库/);
      assert.match(receipt, /HC-Q-FICTIONAL/);
    }
  }
  process.env.NEXT_PUBLIC_FORM_MODE = "preview";
  assert.match(
    renderToStaticMarkup(<InquiryForm locale="en" kind="request" />),
    /Nothing entered here is submitted or saved/,
  );
  // No usable DB exists in this test. A read/storage call would fail; disabled intake
  // must return its explicit pre-save response before reading even the request body.
  process.env.APP_ENV = "trial";
  process.env.INTAKE_ENABLED = "false";
  let bodyReads = 0;
  const request = new Request("https://trial.example/api/intake", { method: "POST" });
  Object.defineProperty(request, "body", {
    get() {
      bodyReads++;
      throw new Error("disabled intake read the body");
    },
  });
  const response = await POST(request);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    error: "Intake is not enabled for this environment.",
    code: "INTAKE_DISABLED",
    saved: false,
  });
  assert.equal(bodyReads, 0);
  console.log("PASS real bilingual forms/receipts and disabled pre-save route without DB access");
} finally {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

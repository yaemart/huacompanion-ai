import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import IndependentGrant from "../../src/components/customer/IndependentGrant";
for (const kind of ["service-case", "inquiry"] as const) {
  const html = renderToStaticMarkup(
    <IndependentGrant
      staffID={2}
      customerID={4}
      target={{ kind, id: 8 }}
      basis={{ revisions: { view: 0, confirm: 0 }, capabilities: { view: false, confirm: false } }}
      onGrant={async () => false}
    />,
  );
  assert.match(html, /独立授权/);
  assert.doesNotMatch(html, /checked=|value="view" selected|value="confirm-quote" selected/);
  assert.match(html, /<button[^>]*disabled[^>]*>提交独立授权/);
  if (kind === "inquiry") assert.doesNotMatch(html, /<option[^>]*value="confirm-quote"/);
  else assert.match(html, /<option[^>]*value="confirm-quote"/);
}
console.log(
  "PASS independent grant SSR: explicit scope, zero selections and no implicit quote confirmation",
);

import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import CrmGrant from "../../src/components/customer/CrmGrant";
for (const kind of ["service-case", "inquiry"] as const) {
  const html = renderToStaticMarkup(
    <CrmGrant staffID={2} customerID={4} target={{ kind, id: 8 }} onGrant={async () => false} />,
  );
  assert.doesNotMatch(html, /checked=|value="view" selected|value="confirm-quote" selected/);
  assert.match(html, /<button[^>]*disabled[^>]*>提交CRM授权/);
  if (kind === "inquiry") assert.doesNotMatch(html, /<option[^>]*value="confirm-quote"/);
}
console.log("PASS CRM grant SSR zero source/capability/ack and no basis no submit");

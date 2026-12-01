import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import RevokeAccess from "../../src/components/customer/RevokeAccess";
for (const kind of ["service-case", "inquiry"] as const) {
  const html = renderToStaticMarkup(
    <RevokeAccess
      staffID={2}
      customerID={4}
      target={{ kind, id: 8 }}
      onGrant={async () => false}
    />,
  );
  assert.match(html, /撤销授权/);
  assert.doesNotMatch(
    html,
    /checked=|value="revoke-source" selected|value="revoke-capability" selected|value="view" selected/,
  );
  assert.match(html, /<button[^>]*disabled[^>]*>提交撤销/);
  if (kind === "inquiry") assert.doesNotMatch(html, /<option[^>]*value="confirm-quote"/);
}
console.log(
  "PASS revocation SSR zero selections, no scope/basis no submit, inquiry cannot confirm",
);

import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ImportedRevoke from "../../src/components/customer/ImportedRevoke";
const html = renderToStaticMarkup(
  <ImportedRevoke
    staffID={2}
    customerID={4}
    target={{ kind: "inquiry", id: 8 }}
    basis={{ docs: [{ sourceID: 3, kind: "legacy-import", revokedAt: null }] } as never}
    onExpired={() => {}}
    onUnavailable={() => {}}
    onGrant={async () => false}
  />,
);
assert.match(html, /整组导入来源撤销/);
assert.match(html, /不解除CRM关系/);
assert.doesNotMatch(html, /checked=""/);
assert.match(html, /type="submit" disabled=""/);
assert.doesNotMatch(html, /name="legacyLinkID"/);
console.log("PASS D3a2j SSR defaults and no arbitrary linkID input");

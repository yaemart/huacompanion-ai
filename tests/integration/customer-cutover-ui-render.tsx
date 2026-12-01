import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import AccessCutover from "../../src/components/customer/AccessCutover";
const html = renderToStaticMarkup(
  <AccessCutover customerID={4} staffID={2} onExpired={() => {}} />,
);
assert.match(html, /转换预检/);
assert.match(html, /报价确认须逐单核验/);
assert.match(html, /后续新单默认不继承/);
assert.match(html, /<button[^>]*disabled[^>]*>应用转换/);
assert.doesNotMatch(html, /checked|type="checkbox"/);
console.log("PASS administrator cutover SSR defaults: explicit legacy/new scope and closed apply");

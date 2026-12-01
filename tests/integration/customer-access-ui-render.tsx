import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import CustomerLink from "../../src/components/customer/CustomerLink";
import AccessManager from "../../src/components/customer/AccessManager";
const target = { kind: "service-case" as const, id: 8 };
const html = renderToStaticMarkup(
  <CustomerLink
    inquiryID={4}
    target={target}
    staffID={2}
    onDenied={() => {}}
    beginWrite={() => () => {}}
    onGrant={async () => false}
    onUnavailable={() => {}}
  />,
);
assert.match(html, /客户业务授权/);
assert.match(html, /服务单.*#.*8/);
assert.match(html, /<label>客户已验证邮箱/);
assert.match(html, /<button[^>]*disabled[^>]*>核验客户/);
assert.doesNotMatch(html, /来源 #|代表证据/);
assert.match(html, /未核验时仅可按邮箱定向撤销/);
assert.match(html, /<button[^>]*disabled[^>]*>确认核验并关联/);
assert.doesNotMatch(html, /type="checkbox"|checked|sessionStorage/);
const grants = renderToStaticMarkup(
  <AccessManager
    customerID={7}
    target={target}
    staffID={2}
    onExpired={() => {}}
    onGrant={async () => false}
    onUnavailable={() => {}}
  />,
);
assert.match(grants, /服务单.*#.*8/);
assert.match(grants, /客户.*#.*7/);
assert.match(grants, /产品授权写入尚未开放/);
assert.match(grants, /aria-busy="true"/);
assert.match(grants, /<button[^>]*disabled[^>]*>下一页/);
assert.doesNotMatch(grants, /checked=|代表证据/);
console.log(
  "PASS D3a1 SSR: explicit target, no initial customer data or selected capability, closed writes",
);

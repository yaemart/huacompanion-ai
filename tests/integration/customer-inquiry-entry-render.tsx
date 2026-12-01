import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import CustomerLink from "../../src/components/customer/CustomerLink";
const props = {
  inquiryID: 17,
  target: { kind: "inquiry" as const, id: 17 },
  staffID: 9,
  standalone: true,
  onDenied() {},
  beginWrite: () => () => {},
  onGrant: async () => false,
  onUnavailable() {},
};
const html = renderToStaticMarkup(<CustomerLink {...props} />);
assert.match(html, /核验客户/);
assert.doesNotMatch(html, /撤销关联|确认核验并关联|旧咨询关联管理/);
const desk = renderToStaticMarkup(
  React.createElement((await import("../../src/components/customer/InquiryAccessDesk")).default, {
    inquiryID: 17,
    staffID: 9,
    administrator: true,
  }),
);
assert.doesNotMatch(desk, /<input|<textarea|客户 #|PRIVATE/);
assert.match(desk, /正在核对咨询范围/);
console.log("PASS D3a2h standalone SSR never exposes legacy broad link mutations");

import assert from "node:assert/strict";
import test from "node:test";
import { publicQuote } from "../src/lib/business.ts";
import { quoteLinesView } from "../src/lib/quote-lines.ts";
import { quoteMargin } from "../src/server/business/quote-margin.ts";
import { quoteV3ContractFixture } from "./helpers/quote-v3-contract-fixture.ts";

test("legacy public projection refuses a valid frozen format3 instead of dropping its contract", () => {
  assert.throws(() => publicQuote({ ...quoteV3ContractFixture(), status: "sent" }));
});
test("legacy line projection refuses format3 instead of showing only basic fees", () => {
  const q = quoteV3ContractFixture();
  assert.throws(() => quoteLinesView(q.lines, q.lineFormat));
});
test("legacy margin refuses format3 even when an old aggregate cost says zero", () => {
  const q = { ...quoteV3ContractFixture(), internalCostMinor: 0 };
  assert.throws(() => quoteMargin(q.lines, q, []));
});
const old = {
  id: 7,
  revision: 2,
  status: "sent",
  title: "Old",
  currency: "CNY",
  totalMinor: 100,
  lines: [
    {
      label: "Fee",
      quantity: 1,
      unitMinor: 100,
      lineId: "a",
      serviceName: "Provider",
      providerId: 99,
    },
  ],
};
test("format1 public DTO preserves exact historical keys, nulls and byte order", () => {
  assert.equal(
    JSON.stringify(publicQuote(old)),
    '{"id":7,"revision":2,"status":"sent","title":"Old","scope":null,"included":null,' +
      '"excluded":null,"terms":null,"currency":"CNY","totalMinor":100,"expiresAt":null,' +
      '"sentAt":null,"confirmedAt":null,"lines":[{"label":"Fee","quantity":1,"unitMinor":100}]}',
  );
});
test("format2 public DTO preserves exact historical keys and strips private provider identity", () => {
  assert.equal(
    JSON.stringify(publicQuote({ ...old, lineFormat: 2 })),
    '{"id":7,"revision":2,"status":"sent","title":"Old","scope":null,"included":null,' +
      '"excluded":null,"terms":null,"currency":"CNY","totalMinor":100,"expiresAt":null,' +
      '"sentAt":null,"confirmedAt":null,"lines":[{"label":"Fee","quantity":1,"unitMinor":100,' +
      '"lineId":"a","serviceName":"Provider"}]}',
  );
});

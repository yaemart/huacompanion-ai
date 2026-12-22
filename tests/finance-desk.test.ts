import assert from "node:assert/strict";
import test from "node:test";
import { rejectedWrite } from "../src/components/finance/desk-client.ts";

test("finance desk releases only explicit F15 rejections, including a known 503", () => {
  const error = "资金请求未完成";
  for (const code of [400, 401, 403, 404, 409, 413, 503])
    assert.equal(rejectedWrite(code, { error }), true);
  assert.equal(rejectedWrite(503, { error, outcome: "commit-unknown" }), false);
  assert.equal(rejectedWrite(503, { error: "upstream unavailable" }), false);
  assert.equal(rejectedWrite(503, null), false);
  assert.equal(rejectedWrite(502, { error }), false);
});

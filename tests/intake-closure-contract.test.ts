import assert from "node:assert/strict";
import { test } from "node:test";
import { intakeClosed } from "../src/lib/trial-form-copy.ts";

test("intake closure requires matching 503/code and explicit saved false", () => {
  for (const [status, result, want] of [
    [503, { code: "INTAKE_DISABLED", saved: false }, true],
    [503, { code: "INTAKE_DISABLED" }, false],
    [503, { code: "INTAKE_DISABLED", saved: true }, false],
    [503, { code: "INTAKE_DISABLED", saved: 0 }, false],
    [503, { code: "OTHER", saved: false }, false],
    [500, { code: "INTAKE_DISABLED", saved: false }, false],
    [200, { code: "INTAKE_DISABLED", saved: false }, false],
    [503, null, false],
  ] as const)
    assert.equal(intakeClosed(status, result), want, JSON.stringify({ status, result }));
});

import assert from "node:assert/strict";
import test from "node:test";
import { customerStatus } from "../src/lib/customer-copy.ts";
import { inquiryStatusLabels, coordinationStageLabels } from "../src/lib/inquiry-status.ts";
test("valid inquiry states have customer labels rather than a failure message", () => {
  for (const locale of ["en", "zh"] as const)
    for (const key of [
      ...Object.keys(inquiryStatusLabels),
      ...Object.keys(coordinationStageLabels),
    ])
      assert.ok(customerStatus[locale][key], `${locale} missing ${key}`);
});

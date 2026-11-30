import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { confirmQuote } from "../../src/server/business/service";
import type { CustomerIdentity } from "../../src/server/customer/service";
import type { AccessConfirmInput } from "../../src/server/customer/business-confirm";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const fixture = JSON.parse(readFileSync(process.argv[2], "utf8")) as {
  customer: CustomerIdentity;
  input: AccessConfirmInput;
};
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const result = await confirmQuote(p, fixture.customer, fixture.input);
  assert.equal(result.duplicate, true);
  console.log(`RESULT_JSON=${JSON.stringify(result)}`);
} finally {
  await p.destroy();
}
process.exit(0);

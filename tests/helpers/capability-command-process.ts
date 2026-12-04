import assert from "node:assert/strict";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
assertCrmTarget(process.env.DATABASE_URL ?? "");
assert.equal(process.env.APP_ENV, "local");
assert.equal(process.env.HUA_CRM_ISOLATED, "true");
assert.equal(process.env.HUA_DEMO_SCHEMA_PUSH, "false");
const { actorID, body } = JSON.parse(process.env.HUA_CAPABILITY_REPLAY ?? "null");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const { providerCapabilityCommand } = await import("../../src/server/catalog/capabilities");
  const receipt = await providerCapabilityCommand(p, { id: actorID, collection: "staff" }, body);
  console.log("CAPABILITY_RECEIPT " + JSON.stringify(receipt));
} finally {
  await p.destroy();
}
process.exit(0);

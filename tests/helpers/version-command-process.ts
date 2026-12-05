import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
assertCrmTarget(process.env.DATABASE_URL ?? "");
if (
  process.env.APP_ENV !== "local" ||
  process.env.HUA_CRM_ISOLATED !== "true" ||
  process.env.HUA_DEMO_SCHEMA_PUSH !== "false"
)
  throw Error("Isolated runner only");
const { getPayload } = await import("payload");
const { catalogVersionCommand } = await import("../../src/server/catalog/pricing");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const input = JSON.parse(process.env.HUA_VERSION_REPLAY ?? "null");
  const result = await catalogVersionCommand(
    p,
    { id: input.actorID, collection: "staff" },
    input.body,
  );
  console.log("VERSION_RECEIPT " + JSON.stringify(result));
} finally {
  await p.destroy();
}
process.exit(0);

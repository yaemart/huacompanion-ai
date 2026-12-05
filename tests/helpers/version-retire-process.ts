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
const { authenticateCrm } = await import("../../src/server/crm/access");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const input = JSON.parse(process.env.HUA_VERSION_REPLAY ?? "null");
  const actor = await authenticateCrm(p, new Headers({ authorization: `JWT ${input.token}` }));
  console.log(
    "RETIRE_RECEIPT " + JSON.stringify(await catalogVersionCommand(p, actor, input.body)),
  );
} finally {
  await p.destroy();
}
process.exit(0);

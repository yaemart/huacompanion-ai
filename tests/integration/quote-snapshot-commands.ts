import assert from "node:assert/strict";
import pg from "pg";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { quoteCommandPreflight } from "../helpers/quote-command-preflight.mjs";

await quoteCommandPreflight();
assertCrmTarget(process.env.DATABASE_URL ?? "");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const path = "../../src/server/business/quote-v3-service";
  const service = await import(path).catch((error: { code?: string }) => {
    if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
    return {};
  });
  assert.equal(
    typeof Reflect.get(service, "quoteV3Action"),
    "function",
    "atomic quote action exists",
  );
  if (process.env.HUA_QUOTE_COMMAND_STARTUP_PROBE !== "true") {
    const { quoteCommandStartupChecks } = await import("../helpers/quote-command-startup-checks");
    await quoteCommandStartupChecks(p, db);
  }
  const { quoteCommandChecks } = await import("../helpers/quote-command-checks");
  const fixture = await quoteCommandChecks(p, db, service.quoteV3Action);
  const { quoteCommandLegacy } = await import("../helpers/quote-command-legacy");
  await quoteCommandLegacy(fixture, db);
  const { quoteCommandRecovery } = await import("../helpers/quote-command-recovery");
  await quoteCommandRecovery(fixture, db, service.quoteV3Action);
  const { quoteCommandLimit } = await import("../helpers/quote-command-limit");
  await quoteCommandLimit(fixture, db, service.quoteV3Action);
  const { quoteCommandRaces } = await import("../helpers/quote-command-races");
  await quoteCommandRaces(p, db, service.quoteV3Action);
} finally {
  await p.destroy();
  await db.end();
}
process.exit(0);

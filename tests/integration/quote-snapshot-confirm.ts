import assert from "node:assert/strict";
import pg from "pg";
import { quoteCommandPreflight } from "../helpers/quote-command-preflight.mjs";

await quoteCommandPreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  if (process.env.HUA_QUOTE_COMMAND_STARTUP_PROBE !== "true") {
    const { quoteCommandStartupChecks } = await import("../helpers/quote-command-startup-checks");
    await quoteCommandStartupChecks(p, db, [
      "tests/integration/quote-snapshot-confirm.ts",
      "tests/helpers/quote-v3-confirm-replay-child.ts",
    ]);
  }
  const path = "../../src/server/customer/quote-v3-confirm";
  const target = await import(path).catch((error: { code?: string }) => {
    if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
    return {};
  });
  assert.equal(
    typeof target.confirmQuoteV3,
    "function",
    "B11 preparation: service boundary must exist",
  );
  const { quoteConfirmChecks } = await import("../helpers/quote-confirm-checks");
  const { quoteConfirmEligibility } = await import("../helpers/quote-confirm-eligibility");
  const { quoteConfirmEffects } = await import("../helpers/quote-confirm-effects");
  const { quoteConfirmRecovery } = await import("../helpers/quote-confirm-recovery");
  const { quoteConfirmRaces } = await import("../helpers/quote-confirm-races");
  const failures: unknown[] = [];
  for (const check of [
    quoteConfirmChecks,
    quoteConfirmEligibility,
    quoteConfirmEffects,
    quoteConfirmRecovery,
    quoteConfirmRaces,
  ]) {
    try {
      await check(p, db, target.confirmQuoteV3);
    } catch (error) {
      failures.push(error);
      console.error(check.name, error);
    }
  }
  if (failures.length) throw new AggregateError(failures, "B11 checks failed");
} finally {
  await p.destroy();
  await db.end();
}
process.exit(0);

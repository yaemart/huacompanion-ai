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
  const { confirmQuoteV3 } = await import("../../src/server/customer/quote-v3-confirm");
  const { quoteConfirmChecks } = await import("../helpers/quote-confirm-checks");
  const { quoteConfirmEligibility } = await import("../helpers/quote-confirm-eligibility");
  const { quoteConfirmEffects } = await import("../helpers/quote-confirm-effects");
  const { quoteConfirmRecovery } = await import("../helpers/quote-confirm-recovery");
  const { quoteConfirmRaces } = await import("../helpers/quote-confirm-races");
  const { quoteConfirmReview } = await import("../helpers/quote-confirm-review");
  await quoteConfirmChecks(p, db, confirmQuoteV3);
  await quoteConfirmEligibility(p, db, confirmQuoteV3, "command");
  await quoteConfirmEffects(p, db, confirmQuoteV3);
  await quoteConfirmRecovery(p, db, confirmQuoteV3);
  await quoteConfirmRaces(p, db, confirmQuoteV3);
  await quoteConfirmReview(p, db, confirmQuoteV3, "command");
} finally {
  await p.destroy();
  await db.end();
}
process.exit(0);

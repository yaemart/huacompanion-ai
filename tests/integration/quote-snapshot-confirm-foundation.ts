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
      "tests/integration/quote-snapshot-confirm-foundation.ts",
    ]);
  }
  const { quoteConfirmFoundation, verifyConfirmFoundation } =
    await import("../helpers/quote-confirm-foundation");
  const { quoteConfirmEligibility } = await import("../helpers/quote-confirm-eligibility");
  const { quoteConfirmReview } = await import("../helpers/quote-confirm-review");
  const { quoteConfirmFoundationRaces } = await import("../helpers/quote-confirm-foundation-races");
  await quoteConfirmFoundation(p, db);
  await quoteConfirmEligibility(p, db, verifyConfirmFoundation);
  await quoteConfirmFoundationRaces(p, db, verifyConfirmFoundation);
  await quoteConfirmReview(p, db, verifyConfirmFoundation);
} finally {
  await p.destroy();
  await db.end();
}
process.exit(0);

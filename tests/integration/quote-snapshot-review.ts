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
    await quoteCommandStartupChecks(p, db, ["tests/integration/quote-snapshot-review.ts"]);
  }
  const { quoteSubmissionChecks } = await import("../helpers/quote-submission-checks");
  await quoteSubmissionChecks(p, db);
  const { quoteSubmissionEligibility } = await import("../helpers/quote-submission-eligibility");
  await quoteSubmissionEligibility(p, db);
  const { quoteSubmissionRaces } = await import("../helpers/quote-submission-races");
  await quoteSubmissionRaces(p);
  const { quoteSubmissionRecovery } = await import("../helpers/quote-submission-recovery");
  await quoteSubmissionRecovery(p, db);
} finally {
  await p.destroy();
  await db.end();
}
process.exit(0);

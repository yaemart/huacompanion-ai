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
  const { quoteSubmissionFromPrice } = await import("../helpers/quote-submission-from-price");
  const failures: unknown[] = [];
  for (const check of [quoteSubmissionFromPrice, quoteSubmissionEligibility]) {
    try {
      await check(p, db);
    } catch (error) {
      console.error(check.name, error);
      failures.push(error);
    }
  }
  if (failures.length) throw new AggregateError(failures, "Submission review checks failed");
  const { quoteSubmissionRaces } = await import("../helpers/quote-submission-races");
  await quoteSubmissionRaces(p);
  const { quoteSubmissionRecovery } = await import("../helpers/quote-submission-recovery");
  await quoteSubmissionRecovery(p, db);
  const { quoteDecisionChecks } = await import("../helpers/quote-decision-checks");
  await quoteDecisionChecks(p, db);
  const { quoteDecisionReviewChecks } = await import("../helpers/quote-decision-review-checks");
  await quoteDecisionReviewChecks(p, db);
  const { quoteDecisionStates } = await import("../helpers/quote-decision-states");
  await quoteDecisionStates(p, db);
  const { quoteDecisionProof } = await import("../helpers/quote-decision-proof");
  await quoteDecisionProof(p, db);
  const { quoteDecisionRaces } = await import("../helpers/quote-decision-races");
  await quoteDecisionRaces(p);
  const { quoteDecisionRecovery } = await import("../helpers/quote-decision-recovery");
  await quoteDecisionRecovery(p, db);
} finally {
  await p.destroy();
  await db.end();
}
process.exit(0);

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
    await quoteCommandStartupChecks(p, db, ["tests/integration/quote-snapshot-projection.ts"]);
  }
  const { quoteProjectionChecks } = await import("../helpers/quote-projection-checks");
  const { quoteProjectionMatrix } = await import("../helpers/quote-projection-matrix");
  const { quoteProjectionIntegrity } = await import("../helpers/quote-projection-integrity");
  const { quoteProjectionRaces } = await import("../helpers/quote-projection-races");
  const { quoteProjectionReviewChecks } = await import("../helpers/quote-projection-review-checks");
  const { quotePrivateProjectionChecks } =
    await import("../helpers/quote-private-projection-checks");
  const { quotePrivateProjectionMatrix } =
    await import("../helpers/quote-private-projection-matrix");
  const { quotePrivateProjectionIntegrity } =
    await import("../helpers/quote-private-projection-integrity");
  const { quotePrivateProjectionRaces } = await import("../helpers/quote-private-projection-races");
  const { quotePrivateProjectionStates } =
    await import("../helpers/quote-private-projection-states");
  const failures: unknown[] = [];
  const { quotePrivateProjectionReview, quotePrivateUnpublishedHistory } =
    await import("../helpers/quote-private-projection-review");
  for (const check of [
    quoteProjectionChecks,
    quoteProjectionMatrix,
    quoteProjectionIntegrity,
    quoteProjectionRaces,
    quoteProjectionReviewChecks,
    quotePrivateProjectionChecks,
    quotePrivateProjectionMatrix,
    quotePrivateProjectionIntegrity,
    quotePrivateProjectionRaces,
    quotePrivateProjectionStates,
    quotePrivateProjectionReview,
    quotePrivateUnpublishedHistory,
  ]) {
    try {
      await check(p, db);
    } catch (error) {
      failures.push(error);
      console.error(check.name, error);
    }
  }
  if (failures.length) throw new AggregateError(failures, "Projection checks failed");
} finally {
  await p.destroy();
  await db.end();
}
process.exit(0);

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
  await quoteProjectionChecks(p, db);
  const { quoteProjectionMatrix } = await import("../helpers/quote-projection-matrix");
  await quoteProjectionMatrix(p, db);
  const { quoteProjectionIntegrity } = await import("../helpers/quote-projection-integrity");
  await quoteProjectionIntegrity(p, db);
  const { quoteProjectionRaces } = await import("../helpers/quote-projection-races");
  await quoteProjectionRaces(p, db);
  const { quoteProjectionReviewChecks } = await import("../helpers/quote-projection-review-checks");
  await quoteProjectionReviewChecks(p, db);
} finally {
  await p.destroy();
  await db.end();
}
process.exit(0);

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
    await quoteCommandStartupChecks(p, db, ["tests/integration/quote-snapshot-lifecycle.ts"]);
  }
  const { quoteLifecycleReasonMigration } = await import("../helpers/quote-lifecycle-reason");
  await quoteLifecycleReasonMigration(db);
  const { quoteLifecycleReviewChecks } = await import("../helpers/quote-lifecycle-review-checks");
  await quoteLifecycleReviewChecks(p, db);
  const { quoteLifecycleChecks } = await import("../helpers/quote-lifecycle-checks");
  await quoteLifecycleChecks(p, db);
  const { quoteLifecycleHistory } = await import("../helpers/quote-lifecycle-history");
  await quoteLifecycleHistory(p, db);
  const { quoteLifecycleAuthority } = await import("../helpers/quote-lifecycle-authority");
  await quoteLifecycleAuthority(p, db);
  const { quoteLifecycleEligibility } = await import("../helpers/quote-lifecycle-eligibility");
  await quoteLifecycleEligibility(p, db);
  const { quoteLifecyclePriceExpiry } = await import("../helpers/quote-lifecycle-price-expiry");
  await quoteLifecyclePriceExpiry(p, db);
  const { quoteLifecycleStates } = await import("../helpers/quote-lifecycle-states");
  await quoteLifecycleStates(p, db);
  const { quoteLifecycleLegacy } = await import("../helpers/quote-lifecycle-legacy");
  await quoteLifecycleLegacy(p, db);
  const { quoteLifecycleEffects } = await import("../helpers/quote-lifecycle-effects");
  await quoteLifecycleEffects(p, db);
  const { quoteLifecycleProof } = await import("../helpers/quote-lifecycle-proof");
  await quoteLifecycleProof(p, db);
  const { quoteLifecycleReason } = await import("../helpers/quote-lifecycle-reason");
  await quoteLifecycleReason(p, db);
  const { quoteLifecycleLegacyRaces } = await import("../helpers/quote-lifecycle-legacy-races");
  await quoteLifecycleLegacyRaces(p);
  const { quoteLifecycleCatalogRaces } = await import("../helpers/quote-lifecycle-catalog-races");
  await quoteLifecycleCatalogRaces(p);
  const { quoteLifecycleAuthRaces } = await import("../helpers/quote-lifecycle-auth-races");
  await quoteLifecycleAuthRaces(p, db);
  const { quoteLifecycleRecovery } = await import("../helpers/quote-lifecycle-recovery");
  await quoteLifecycleRecovery(p, db);
} finally {
  await p.destroy();
  await db.end();
}
process.exit(0);

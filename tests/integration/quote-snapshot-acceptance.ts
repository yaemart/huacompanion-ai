import pg from "pg";
import { quoteCommandPreflight } from "../helpers/quote-command-preflight.mjs";

await quoteCommandPreflight();
// A negative startup probe reaching here is itself a failure for its parent.
if (process.env.HUA_QUOTE_COMMAND_STARTUP_PROBE === "true") process.exit(0);
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const { quoteCommandStartupChecks } = await import("../helpers/quote-command-startup-checks");
  await quoteCommandStartupChecks(p, db, ["tests/integration/quote-snapshot-acceptance.ts"]);
  const { quoteAcceptanceUpgrade } = await import("../helpers/quote-acceptance-upgrade");
  const { quoteAcceptanceLifecycle } = await import("../helpers/quote-acceptance-lifecycle");
  await quoteAcceptanceUpgrade(p, db);
  await quoteAcceptanceLifecycle(p, db);
  const { quoteAcceptanceReporting } = await import("../helpers/quote-acceptance-reporting");
  await quoteAcceptanceReporting(p, db);
  const { quoteAcceptanceRaces } = await import("../helpers/quote-acceptance-races");
  await quoteAcceptanceRaces(p, db);
} finally {
  await p.destroy();
  await db.end();
}
process.exit(0);

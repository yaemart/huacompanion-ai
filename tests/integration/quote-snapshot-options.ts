import assert from "node:assert/strict";
import pg from "pg";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";

assertCrmTarget(process.env.DATABASE_URL ?? "");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const path = "../../src/server/business/quote-v3-catalog";
  const catalog = await import(path).catch((error: { code?: string }) => {
    if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
    return {};
  });
  assert.equal(
    typeof Reflect.get(catalog, "quoteCatalogOptions"),
    "function",
    "case-bound quote catalog options must exist",
  );
  const { quoteOptionsChecks } = await import("../helpers/quote-options-checks");
  const fixture = await quoteOptionsChecks(p, db);
  assert.equal(
    typeof Reflect.get(catalog, "resolveQuoteCatalogReferencesInTransaction"),
    "function",
    "exact quote references must resolve in the owned transaction",
  );
  const { quoteReferenceChecks } = await import("../helpers/quote-reference-checks");
  const { quoteOptionsRaces } = await import("../helpers/quote-options-races");
  await quoteOptionsRaces(fixture, db);
  await quoteReferenceChecks(fixture, db);
  assert.equal(
    typeof Reflect.get(catalog, "resolveQuoteCatalogInTransaction"),
    "function",
    "complete responsibility, payment and cost resolution must exist",
  );
  const { quoteAssemblyChecks } = await import("../helpers/quote-assembly-checks");
  await quoteAssemblyChecks(p, db);
} finally {
  await p.destroy();
  await db.end();
}
process.exit(0);

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import {
  catalogMaintenanceEnvironmentMatches,
  catalogMaintenanceWritesReleased,
} from "../../src/server/catalog/maintenance-release";
import { databaseFingerprints } from "./database-fingerprints";

/** The caller's next write uses this same valid body and key after the marker is restored. */
export async function verifyCatalogDatabaseMarker(
  p: Payload,
  base: string,
  staff: Record<string, string>,
  body: unknown,
) {
  const env = process.env;
  assert.equal(catalogMaintenanceEnvironmentMatches(env, env.DATABASE_URL!), true);
  assert.equal(await catalogMaintenanceWritesReleased(p), true);
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const original = "hua-catalog-maintenance:" + env.HUA_CATALOG_MAINTENANCE_RUN_ID;
  const setMarker = async (expected: string, marker: string) => {
    const result = await pool.query<{ statement: string }>(
      "SELECT format('COMMENT ON DATABASE %I IS %L', datname, $2::text) AS statement FROM pg_database " +
        "WHERE datname=current_database() AND datname=$3 AND shobj_description(oid,'pg_database')=$1",
      [expected, marker, env.HUA_CATALOG_MAINTENANCE_SOURCE_DB],
    );
    assert.equal(result.rowCount, 1, "only this run's already verified random database");
    await pool.query(result.rows[0].statement);
  };
  const mismatch = "hua-catalog-maintenance:" + randomUUID().replaceAll("-", "");
  const before = await databaseFingerprints(pool);
  await setMarker(original, mismatch);
  try {
    assert.equal(catalogMaintenanceEnvironmentMatches(env, env.DATABASE_URL!), true);
    for (const [origin, data] of [
      [base, JSON.stringify(body)],
      ["https://other.example.invalid", JSON.stringify(body)],
      [base, "{"],
    ]) {
      const r = await fetch(base + "/api/business/catalog-versions", {
        method: "POST",
        headers: { ...staff, origin, "content-type": "application/json" },
        body: data,
      });
      assert.equal(r.status, 503);
      assert.match(r.headers.get("cache-control") ?? "", /no-store/);
      assert.deepEqual(await r.json(), { error: "目录版本维护暂未开放" });
    }
    assert.deepEqual(await databaseFingerprints(pool), before);
  } finally {
    await setMarker(mismatch, original);
  }
  assert.equal(await catalogMaintenanceWritesReleased(p), true);
  console.log(
    "PASS P2a S01 native catalog POST refuses mismatched physical database comment with 503/no-store and zero row changes; run marker restored",
  );
}

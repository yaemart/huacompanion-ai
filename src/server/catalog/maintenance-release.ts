import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { lstat, realpath } from "node:fs/promises";
import { assertCrmTarget } from "../../../scripts/lib/crm-test-target.mjs";

type MaintenanceEnvironment = Record<string, string | undefined>;

export function catalogMaintenanceUnavailableResponse() {
  return Response.json(
    { error: "目录版本维护暂未开放" },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}

export function catalogMaintenanceEnvironmentMatches(
  env: MaintenanceEnvironment,
  raw: string,
): boolean {
  const runID = env.HUA_CATALOG_MAINTENANCE_RUN_ID ?? "";
  const databaseName = env.HUA_CATALOG_MAINTENANCE_SOURCE_DB ?? "";
  if (
    env.APP_ENV !== "local" ||
    env.APP_URL !== "http://127.0.0.1:3201" ||
    env.HUA_CRM_ISOLATED !== "true" ||
    env.HUA_DEMO_SCHEMA_PUSH !== "false" ||
    env.HUA_CATALOG_MAINTENANCE_ACCEPTANCE !== "true" ||
    !/^[a-f0-9]{32}$/.test(runID) ||
    !/^hua_crm_test_[a-f0-9]{32}$/.test(databaseName)
  )
    return false;
  try {
    const url = assertCrmTarget(raw, env);
    return url.pathname.slice(1) === databaseName;
  } catch {
    return false;
  }
}

export async function catalogMaintenanceWritesReleased(p: Payload): Promise<boolean> {
  const env = process.env;
  const raw = env.DATABASE_URL ?? "";
  if (!catalogMaintenanceEnvironmentMatches(env, raw)) return false;
  try {
    const pool = (p.db as unknown as PostgresAdapter).pool;
    if (pool.options.connectionString !== raw) return false;
    const url = assertCrmTarget(raw, env);
    const result = await pool.query<{
      currentUser: string;
      databaseName: string;
      dataDirectory: string;
      serverVersion: string;
      runMarker: string | null;
    }>(`
      SELECT
        current_user AS "currentUser",
        current_database() AS "databaseName",
        current_setting('data_directory') AS "dataDirectory",
        current_setting('server_version_num') AS "serverVersion",
        (
          SELECT shobj_description(oid, 'pg_database')
          FROM pg_database
          WHERE datname = current_database()
        ) AS "runMarker"
    `);
    const row = result.rows[0];
    if (
      result.rows.length !== 1 ||
      row.currentUser !== "crm_owner" ||
      row.databaseName !== url.pathname.slice(1) ||
      row.databaseName !== env.HUA_CATALOG_MAINTENANCE_SOURCE_DB ||
      Number(row.serverVersion) < 150000 ||
      Number(row.serverVersion) >= 160000 ||
      row.runMarker !== `hua-catalog-maintenance:${env.HUA_CATALOG_MAINTENANCE_RUN_ID}`
    )
      return false;
    if (env.CRM_CLUSTER_ROOT === "/var/lib/postgresql/data")
      return row.dataDirectory === env.CRM_CLUSTER_ROOT;
    const local = await lstat(".local");
    const cluster = env.CRM_CLUSTER_ROOT;
    if (
      !local.isDirectory() ||
      local.uid !== process.getuid?.() ||
      (await realpath(".local")) !== `${process.cwd()}/.local` ||
      !cluster ||
      (await realpath(cluster)) !== (await realpath(".local/crm/pgdata")) ||
      (await realpath(row.dataDirectory)) !== (await realpath(".local/crm/pgdata"))
    )
      return false;
    return true;
  } catch {
    return false;
  }
}

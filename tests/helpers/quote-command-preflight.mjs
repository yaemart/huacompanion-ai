import { assertRestoreRunner } from "../../scripts/lib/customer-access-restore.mjs";

/** No Payload/config imports or fixture/login writes before this check. */
export async function quoteCommandPreflight() {
  const keys = [
    "DATABASE_URL",
    "APP_ENV",
    "APP_URL",
    "HUA_CRM_ACCEPTANCE",
    "HUA_CRM_ISOLATED",
    "HUA_DEMO_SCHEMA_PUSH",
    "HUA_CRM_RESTORE_RUN_ID",
    "HUA_CRM_RESTORE_SOURCE_DB",
    "HUA_QUOTE_SNAPSHOT_ACCEPTANCE",
    "HUA_QUOTE_SNAPSHOT_RUN_ID",
    "CRM_CLUSTER_ROOT",
  ];
  const snapshot = keys.map((key) => process.env[key]);
  if (
    process.env.APP_ENV !== "local" ||
    process.env.APP_URL !== "http://127.0.0.1:3201" ||
    process.env.HUA_CRM_ACCEPTANCE !== "true" ||
    process.env.HUA_CRM_ISOLATED !== "true" ||
    process.env.HUA_DEMO_SCHEMA_PUSH !== "false" ||
    process.env.HUA_QUOTE_SNAPSHOT_ACCEPTANCE !== "true" ||
    !/^[a-f0-9]{32}$/.test(process.env.HUA_QUOTE_SNAPSHOT_RUN_ID ?? "") ||
    process.env.HUA_QUOTE_SNAPSHOT_RUN_ID !== process.env.HUA_CRM_RESTORE_RUN_ID
  )
    throw Error("Quote command startup purpose rejected");
  // Existing shared guard performs the read-only physical PG15 role/name/path/owner query.
  await assertRestoreRunner();
  if (keys.some((key, index) => process.env[key] !== snapshot[index]))
    throw Error("Quote command startup environment changed");
}

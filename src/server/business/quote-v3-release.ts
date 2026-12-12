import type { Payload, PayloadRequest } from "payload";
import { customerAccessReleased } from "../customer/access-release";
import { assertCrmTarget } from "../../../scripts/lib/crm-test-target.mjs";

export function quoteSnapshotEnvironmentMatches() {
  const env = process.env;
  const run = env.HUA_QUOTE_SNAPSHOT_RUN_ID ?? "";
  if (
    env.APP_ENV !== "local" ||
    env.APP_URL !== "http://127.0.0.1:3201" ||
    env.HUA_CRM_ACCEPTANCE !== "true" ||
    env.HUA_CRM_ISOLATED !== "true" ||
    env.HUA_DEMO_SCHEMA_PUSH !== "false" ||
    env.HUA_QUOTE_SNAPSHOT_ACCEPTANCE !== "true" ||
    !/^[a-f0-9]{32}$/.test(run) ||
    run !== env.HUA_CRM_RESTORE_RUN_ID
  )
    return false;
  try {
    return (
      assertCrmTarget(env.DATABASE_URL ?? "", env).pathname.slice(1) ===
      env.HUA_CRM_RESTORE_SOURCE_DB
    );
  } catch {
    return false;
  }
}

export async function quoteSnapshotReleased(p?: Payload, req?: Partial<PayloadRequest>) {
  const keys = [
    "APP_ENV",
    "APP_URL",
    "DATABASE_URL",
    "CRM_CLUSTER_ROOT",
    "HUA_CRM_ACCEPTANCE",
    "HUA_CRM_ISOLATED",
    "HUA_DEMO_SCHEMA_PUSH",
    "HUA_CRM_RESTORE_RUN_ID",
    "HUA_CRM_RESTORE_SOURCE_DB",
    "HUA_QUOTE_SNAPSHOT_ACCEPTANCE",
    "HUA_QUOTE_SNAPSHOT_RUN_ID",
    "PAYLOAD_DROP_DATABASE",
    "PGOPTIONS",
    "PGHOST",
    "PGPORT",
    "PGDATABASE",
    "PGSERVICE",
    "PGSERVICEFILE",
  ];
  const snapshot = keys.map((key) => process.env[key]);
  return (
    quoteSnapshotEnvironmentMatches() &&
    (await customerAccessReleased(p, req)) &&
    keys.every((key, index) => process.env[key] === snapshot[index])
  );
}

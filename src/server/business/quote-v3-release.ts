import type { Payload, PayloadRequest } from "payload";
import { customerAccessReleased } from "../customer/access-release";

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
  const id = process.env.HUA_QUOTE_SNAPSHOT_RUN_ID ?? "";
  return (
    process.env.HUA_QUOTE_SNAPSHOT_ACCEPTANCE === "true" &&
    /^[a-f0-9]{32}$/.test(id) &&
    id === process.env.HUA_CRM_RESTORE_RUN_ID &&
    (await customerAccessReleased(p, req)) &&
    keys.every((key, index) => process.env[key] === snapshot[index])
  );
}

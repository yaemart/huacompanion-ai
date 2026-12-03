import type { Payload } from "payload";
import { sql, type PostgresAdapter } from "@payloadcms/db-postgres";
import { lstat, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { executeSQL } from "../db-types.ts";
import type { TxReq } from "./access-types";

/** Default closed. Only a runner-owned fictional database may exercise product writes. */
export async function customerAccessReleased(p?: Payload, req?: TxReq): Promise<boolean> {
  if (
    !p ||
    process.env.APP_ENV !== "local" ||
    process.env.HUA_CRM_ACCEPTANCE !== "true" ||
    process.env.HUA_CRM_ISOLATED !== "true" ||
    process.env.HUA_DEMO_SCHEMA_PUSH !== "false" ||
    process.env.APP_URL !== "http://127.0.0.1:3201"
  )
    return false;
  try {
    const raw = process.env.DATABASE_URL ?? "";
    const pool = (p.db as unknown as PostgresAdapter).pool;
    if (pool.options.connectionString !== raw) return false;
    const { assertCrmTarget } = await import("../../../scripts/lib/crm-test-target.mjs");
    const url = assertCrmTarget(raw);
    const runID = process.env.HUA_CRM_RESTORE_RUN_ID ?? "";
    if (
      !/^[a-f0-9]{32}$/.test(runID) ||
      url.pathname.slice(1) !== process.env.HUA_CRM_RESTORE_SOURCE_DB
    )
      return false;
    const parent = resolve(".local"),
      st = await lstat(parent);
    if (!st.isDirectory() || st.uid !== process.getuid?.() || (await realpath(parent)) !== parent)
      return false;
    const cluster = process.env.CRM_CLUSTER_ROOT;
    if (
      cluster !== "/var/lib/postgresql/data" &&
      (!cluster || (await realpath(cluster)) !== (await realpath(".local/crm/pgdata")))
    )
      return false;
    const { verifyRestoreIdentity } =
      await import("../../../scripts/lib/customer-access-restore.mjs");
    const tx = await req?.transactionID;
    if (req && (!tx || !(p.db as unknown as PostgresAdapter).sessions[tx])) return false;
    const connection = tx
      ? {
          query: (statement: string) => executeSQL(p, tx, sql.raw(statement)),
        }
      : pool;
    await verifyRestoreIdentity(connection, url, runID);
    return (
      pool.options.connectionString === process.env.DATABASE_URL &&
      process.env.APP_ENV === "local" &&
      process.env.HUA_CRM_ACCEPTANCE === "true"
    );
  } catch {
    return false;
  }
}

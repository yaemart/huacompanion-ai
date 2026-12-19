import pg from "pg";
import { financeRunID } from "../../scripts/lib/finance-target.mjs";
import { verifyRestoreIdentity } from "../../scripts/lib/customer-access-identity.mjs";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { quoteCommandPreflight } from "./quote-command-preflight.mjs";

// Runs before migrations too. No Payload/config imports or dependence on installed functions.
export async function financePreflight() {
  const run = financeRunID();
  const url = assertCrmTarget(process.env.DATABASE_URL ?? "");
  const dir = process.env.CRM_CLUSTER_ROOT;
  const purpose = process.env.HUA_FINANCE_PURPOSE;
  await quoteCommandPreflight();
  const client = new pg.Client({ connectionString: url.toString() });
  try {
    await client.connect();
    await verifyRestoreIdentity(client, url, run);
    const { rows } = await client.query(
      `SELECT 1 FROM pg_database d JOIN pg_db_role_setting s ON s.setdatabase=d.oid AND s.setrole=0
        WHERE d.datname=current_database() AND pg_get_userbyid(d.datdba)=current_user
        AND ('hua.delivery_owner='||$1::text)=ANY(s.setconfig)
        AND ('hua.finance_owner='||$1::text)=ANY(s.setconfig)
        AND to_regclass('public.fixture_delivery_clearance') IS NULL`,
      [run],
    );
    if (rows.length !== 1) throw Error("Finance ownership rejected");
  } finally {
    await client.end();
  }
  if (
    run !== financeRunID() ||
    purpose !== process.env.HUA_FINANCE_PURPOSE ||
    dir !== process.env.CRM_CLUSTER_ROOT ||
    url.toString() !== process.env.DATABASE_URL ||
    url.pathname.slice(1) !== process.env.HUA_CRM_RESTORE_SOURCE_DB
  )
    throw Error("Finance environment changed");
}

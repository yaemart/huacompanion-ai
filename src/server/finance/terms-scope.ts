import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import { executeSQL } from "../db-types";
import { CrmError } from "../../lib/crm";

// Provisioned only by the isolated runner. A missing table is an error, never an opt-out.
export async function requiresTerms(p: Payload, req: Partial<PayloadRequest>, caseID: number) {
  const { rows } = await executeSQL(
    p,
    (await req.transactionID)!,
    sql`SELECT EXISTS(
    SELECT 1 FROM finance_term_scopes WHERE case_id=${caseID}) AS required`,
  );
  if (typeof rows[0]?.required !== "boolean") throw new CrmError("付款计划范围不可核实", 503);
  return rows[0].required;
}

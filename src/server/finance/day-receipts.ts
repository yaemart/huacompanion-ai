import { sql } from "@payloadcms/db-postgres";
import { digestCommand } from "../../lib/finance/digest";
import { financeReceipt, parseFinance } from "../../lib/finance/protocol";
import type { Reconcile } from "../../lib/finance/types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { hash, scopeKey, type Match } from "./daily-report";
import { fail, signFinanceReceipt } from "./receipts";

export function verifyDay(ctx: DeliveryContext, row: Record<string, unknown>, cmd: Reconcile) {
  const result = financeReceipt({
    action: cmd.action,
    operationKey: cmd.operationKey,
    objectID: row.id,
    revision: row.version,
    resultCode: "recorded",
  });
  const fact = hash([
    row.scope,
    row.statement_id,
    row.previous,
    row.report,
    new Date(String(row.due_at)).toISOString(),
  ]);
  if (
    row.reviewer !== cmd.expectedActorID ||
    row.operation_key !== cmd.operationKey ||
    row.scope !== scopeKey(cmd.caseID, cmd) ||
    row.input_digest !== digestCommand(cmd) ||
    row.fact_digest !== fact ||
    row.object_id !== row.id ||
    Number(row.revision) !== row.version ||
    row.result_code !== "recorded" ||
    row.signature !== signFinanceReceipt(ctx, cmd, result, fact, Number(row.id))
  )
    return fail(503);
  return result;
}

// The authorization of the historical reviewer may have expired. Validate the signed facts,
// without requiring a new session or relying on an unsigned copy of the hold flags.
export async function dayHolds(ctx: DeliveryContext, caseID: number) {
  const { rows } =
    await ctx.query(sql`SELECT DISTINCT ON(b.scope) b.*,e.id,e.input_digest,e.fact_digest,e.operation_key,
 r.signature,r.revision,r.object_id,r.result_code
 FROM finance_reconciliations b JOIN finance_statements s ON s.id=b.statement_id
 JOIN finance_events e ON e.id=b.event_id LEFT JOIN finance_receipts r ON r.event_id=b.event_id
 WHERE s.case_id=${caseID} ORDER BY b.scope,b.version DESC`);
  const holds = new Set<number>();
  for (const row of rows) {
    const cmd = parseFinance(row.command);
    if (cmd.action !== "reconcile" || cmd.caseID !== caseID) return fail(503);
    verifyDay(ctx, row, cmd);
    const result: { rows: Match[] } = JSON.parse(String(row.report));
    for (const item of result.rows) if (item.hold && item.paymentID) holds.add(item.paymentID);
  }
  return holds;
}

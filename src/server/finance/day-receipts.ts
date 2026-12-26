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
    row.reconciliation_case_id !== cmd.caseID ||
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
  const report = JSON.parse(String(row.report));
  if (
    report.outflow &&
    (report.sourceDigest !== cmd.sourceDigest ||
      report.cutoffEventID !== cmd.cutoffEventID ||
      report.review?.scope !== row.scope ||
      report.review.version !== row.version ||
      report.review.ownerID !== row.reviewer ||
      report.review.dueAt !== new Date(String(row.due_at)).toISOString())
  )
    return fail(503);
  return result;
}

// The authorization of the historical reviewer may have expired. Validate the signed facts,
// without requiring a new session or relying on an unsigned copy of the hold flags.
export async function dayRestrictions(ctx: DeliveryContext, caseID: number) {
  const { rows } =
    await ctx.query(sql`SELECT b.*,e.id,e.reconciliation_case_id,e.input_digest,e.fact_digest,e.operation_key,s.case_id,
 r.signature,r.revision,r.object_id,r.result_code
 FROM finance_events e LEFT JOIN finance_reconciliations b ON b.event_id=e.id
 LEFT JOIN finance_statements s ON s.id=b.statement_id LEFT JOIN finance_receipts r ON r.event_id=e.id
 WHERE e.reconciliation_case_id=${caseID} ORDER BY b.scope,b.version DESC`);
  const heads = new Map<string, { event: number; version: number }>();
  const payments = new Set<number>();
  const payables = new Set<number>();
  for (const row of rows) {
    if (row.case_id !== caseID || !row.command) return fail(503);
    const cmd = parseFinance(row.command);
    if (cmd.action !== "reconcile" || cmd.caseID !== caseID) return fail(503);
    verifyDay(ctx, row, cmd);
    const scope = String(row.scope);
    const head = heads.get(scope);
    if (head && (head.event !== row.id || head.version !== row.version)) return fail(503);
    heads.set(scope, { event: Number(row.previous), version: Number(row.version) - 1 });
    if (head) continue;
    const result: { rows: Match[] } = JSON.parse(String(row.report));
    for (const item of result.rows) {
      if (!item.hold) continue;
      if (item.paymentID) payments.add(item.paymentID);
      for (const part of item.portions ?? []) {
        if (part.paymentID) payments.add(part.paymentID);
        if (part.payableID) payables.add(part.payableID);
      }
    }
  }
  for (const head of heads.values()) if (head.version !== 0 || head.event !== 0) return fail(503);
  return { payments, payables };
}
export async function dayHolds(ctx: DeliveryContext, caseID: number) {
  return (await dayRestrictions(ctx, caseID)).payments;
}

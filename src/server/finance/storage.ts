import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { financeRunID } from "../../../scripts/lib/finance-target.mjs";
import { outflowActions } from "../../lib/finance/outflow-protocol";
import { CrmError } from "../../lib/crm";
import { quoteSnapshotReleased } from "../business/quote-v3-release";
import { quoteV3Session } from "../business/quote-v3-transaction";
import { deliveryContext, type DeliveryContext } from "../delivery/resource-transaction";
import { deliveryWrite, readDeliveryTransaction } from "../delivery/transaction";

// LOCAL is cleared on both commit and rollback, before a pool connection is reused.
export async function assertLedgerVersion(ctx: DeliveryContext): Promise<void> {
  const version = await ctx
    .query(
      sql`SELECT public.finance_ledger_version() AS version,
        to_regclass('public.finance_outflow_reads') IS NOT NULL AND
        to_regclass('public.finance_commission_events') IS NOT NULL AND to_regclass('public.finance_commission_decision') IS NOT NULL AND
        to_regclass('public.finance_service_predecessor') IS NOT NULL AND to_regclass('public.finance_service_acceptance') IS NOT NULL AND
        to_regclass('public.finance_one_recovery') IS NOT NULL AND to_regclass('public.finance_recovery_source') IS NOT NULL AND
        to_regprocedure('public.finance_recovery_complete()') IS NOT NULL AND NOT EXISTS(SELECT FROM public.finance_events e
          LEFT JOIN public.finance_outflows o ON o.event_id=e.id
          LEFT JOIN public.finance_receipts r ON r.event_id=e.id
          WHERE e.action=ANY(${"{" + outflowActions.join(",") + "}"}::text[])
          AND (r.event_id IS NULL OR o.id IS NULL OR NOT (o.command ? 'expectedRevision'))) AS complete,
        (SELECT name FROM public.payload_migrations WHERE name LIKE '%\\_finance\\_%'
         ORDER BY name DESC LIMIT 1) AS migration`,
    )
    .catch(() => {
      throw new CrmError("资金账本版本无法核实", 503);
    });
  const row = version.rows[0];
  if (
    row?.version !== 2 ||
    row.complete !== true ||
    row.migration !== "20261226_143000_finance_outflow_day"
  )
    throw new CrmError("资金账本版本无法核实", 503);
  if (!ctx.readOnly) await ctx.query(sql`SELECT set_config('hua.finance_ledger','2',true)`);
}

export async function assertFinanceOwner(ctx: DeliveryContext) {
  const run = financeRunID();
  await quoteV3Session(ctx.p, ctx.req, !ctx.readOnly);
  if (!(await quoteSnapshotReleased(ctx.p, ctx.req)))
    throw new CrmError("资金存储归属无法核实", 503);
  await assertLedgerVersion(ctx);
  const result = await ctx.query(sql`SELECT public.finance_storage_owner(${run},2) AS owned`);
  if (result.rows[0]?.owned !== true || financeRunID() !== run)
    throw new CrmError("资金存储归属无法核实", 503);
}

// Internal transaction boundary only. No command or HTTP entry point is enabled here.
export async function financeStorage<T>(
  p: Payload,
  readOnly: boolean,
  work: (ctx: DeliveryContext) => Promise<T>,
) {
  const run = financeRunID();
  const transaction = readOnly ? readDeliveryTransaction : deliveryWrite;
  return transaction(p, async (req) => {
    const ctx = await deliveryContext(p, req, readOnly);
    await assertFinanceOwner(ctx);
    if (!readOnly) await ctx.query(sql`SELECT set_config('hua.finance_run',${run},true)`);
    const result = await work(ctx);
    await assertFinanceOwner(ctx);
    if (financeRunID() !== run) throw new CrmError("资金存储归属已变更", 503);
    return result;
  });
}

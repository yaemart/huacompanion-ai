import { randomUUID } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import { digestOutflow } from "../../lib/finance/digest";
import { appendOutflow } from "./outflow-journal";
import { decisionSeal } from "../delivery/decision-transaction";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { OutflowScope } from "./outflow-access";
import type { SignedOutflow } from "./outflow-history";
import type { RefundCommand, RefundBasis } from "./refund-basis";
import { fail } from "./receipts";
import type { HoldCommand } from "./refund-holds";
import type { RefundPlan } from "./refund-plan";

type Source = RefundBasis["sources"][number];

async function right(ctx: DeliveryContext, event: number, caseID: number, source: Source) {
  const { entry: e, origin, rootID } = source;
  const line = e.kind === "installment" ? origin : null;
  const surplus = line ? null : rootID;
  const prior =
    await ctx.query(sql`SELECT right_key FROM finance_refund_rights WHERE case_id=${caseID}
   AND origin_line IS NOT DISTINCT FROM ${line} AND surplus_root_id IS NOT DISTINCT FROM ${surplus}
   AND currency=${e.currency} AND matter_key=${origin} FOR UPDATE`);
  if (prior.rows.length) return String(prior.rows[0].right_key);
  const key = randomUUID();
  await ctx.query(sql`INSERT INTO finance_refund_rights(event_id,case_id,right_key,origin_line,surplus_root_id,matter_key,currency)
 VALUES(${event},${caseID},${key},${line},${surplus},${origin},${e.currency})`);
  return key;
}

export async function registerSource(
  ctx: DeliveryContext,
  event: number,
  caseID: number,
  source: {
    rootID: number;
    transferred: boolean;
    entry: Pick<Source["entry"], "kind" | "allocationKey" | "paymentKey" | "currency">;
  },
) {
  const { entry: e, rootID, transferred } = source;
  const key = e.allocationKey;
  const surplus = e.kind === "overpayment";
  const { rows } = await ctx.query(sql`SELECT * FROM finance_outflow_sources WHERE source_key=${key}
 OR (surplus AND ${surplus} AND root_id=${rootID}) FOR UPDATE`);
  if (rows.length) {
    const s = rows[0];
    if (
      s.source_key !== key ||
      s.case_id !== caseID ||
      s.root_id !== rootID ||
      s.currency !== e.currency ||
      s.surplus !== surplus ||
      (transferred
        ? s.credit_key !== key || s.payment_key !== e.paymentKey
        : !surplus && s.detail_id !== key)
    )
      return fail(409);
    return;
  }
  const detail = surplus || transferred ? null : key;
  await ctx.query(sql`INSERT INTO finance_outflow_sources(event_id,case_id,source_key,root_id,currency,detail_id,batch_id,credit_key,payment_key,surplus)
 VALUES(${event},${caseID},${key},${rootID},${e.currency},${detail},
 (SELECT batch_id FROM finance_allocations WHERE source_detail_id=${detail}),${transferred ? key : null},${transferred ? e.paymentKey : null},${surplus})`);
}

async function appendParts(
  ctx: DeliveryContext,
  event: number,
  cmd: RefundCommand | Extract<HoldCommand, { action: "approve-refund" }>,
  plan: RefundPlan,
) {
  const { query } = ctx;
  const { caseID, aftercareKey, basisDigest } = cmd;
  const total = cmd.entries.reduce((n, e) => n + BigInt(e.amountMinor), 0n);
  if (total > 1000000000n) return fail(409);
  await query(sql`INSERT INTO finance_refunds(event_id,case_id,aftercare_key,basis_digest,currency,amount_minor)
 VALUES(${event},${caseID},${aftercareKey},${basisDigest},${cmd.entries[0].currency},${String(total)})`);
  for (const source of [...plan.basis.sources].sort((a, b) =>
    a.entry.allocationKey.localeCompare(b.entry.allocationKey),
  )) {
    const e = source.entry;
    const key = await right(ctx, event, caseID, source);
    await registerSource(ctx, event, caseID, source);
    await query(sql`INSERT INTO finance_refund_parts(event_id,case_id,currency,amount_minor,right_key,source_key,source_revision,destination_ref)
 VALUES(${event},${caseID},${e.currency},${e.amountMinor},${key},${e.allocationKey},${e.allocationRevision},${e.destinationRef})`);
  }
}

export async function appendRefund(
  ctx: DeliveryContext,
  scope: OutflowScope,
  cmd: RefundCommand | HoldCommand,
  plan: RefundPlan,
  previous?: SignedOutflow,
) {
  const record = JSON.stringify(plan);
  const fact = decisionSeal(ctx.p, "refund-record-v1", [digestOutflow(cmd), record]);
  return appendOutflow(
    ctx,
    scope,
    cmd,
    previous,
    fact,
    cmd.action === "cancel-outflow" ? {} : { refundRecord: record },
    async (event) => {
      if (cmd.action !== "cancel-outflow") await appendParts(ctx, event, cmd, plan);
    },
  );
}

export { payableCommand } from "./payables";
export { previewRefund, refundCommand } from "./refund-service";
import { existingDay, submitDay } from "./reconcile";
import { existingMovement, submitConsent, submitTransfer } from "./transfer";
import { existingCorrection, submitCorrection } from "./corrections";
import { existingAllocation, submitAllocation } from "./allocations";
import { existingPayment, customerPayment, staffPayment } from "./payments";
import { existingConsent, signSupplement } from "./sign";
import { existingProposal, submitSupplement } from "./supplement";
import { existingApproval, submitApproval } from "./terms";
import type { Payload } from "payload";
import { CrmError } from "../../lib/crm";
import { quoteV3UUID } from "../../lib/quote-v3-contract";
import {
  parseFinance,
  parseCustomerFunds,
  customerReceipt,
  financeReceipt,
} from "../../lib/finance/protocol";
import type { FinanceReceipt, CustomerReceipt, SafeReceipt } from "../../lib/finance/types";
import type { CrmActor } from "../crm/access";
import type { QuoteV3CustomerPrincipal } from "../customer/quote-v3-auth";
import { financeStorage } from "./storage";

import { sql } from "@payloadcms/db-postgres";
import { refundStages, signedOutflows } from "./outflow-history";
import { fail } from "./receipts";
import { existingOutflow, existingGrant, submitGrant, protectedFinance } from "./transaction";

export type FinancePrincipal =
  { kind: "staff"; user: CrmActor } | { kind: "customer"; customer: QuoteV3CustomerPrincipal };

function parse<T>(read: (v: unknown) => T, raw: unknown) {
  try {
    return read(raw);
  } catch {
    throw new CrmError("资金请求无效", 400);
  }
}
export async function financeCommand(
  p: Payload,
  user: CrmActor,
  raw: unknown,
): Promise<FinanceReceipt> {
  const cmd = parse(parseFinance, raw);
  return protectedFinance(async () => {
    if (
      cmd.action === "register-payment" ||
      cmd.action === "verify-payment" ||
      cmd.action === "reject-payment"
    )
      return staffPayment(p, { kind: "staff", user }, cmd);
    if (cmd.action === "request-correction" || cmd.action === "review-correction")
      return submitCorrection(p, user, cmd);
    if (cmd.action === "reconcile") return submitDay(p, user, cmd);
    if (cmd.action === "transfer") return submitTransfer(p, user, cmd);
    if (cmd.action === "allocate") return submitAllocation(p, user, cmd);
    if (cmd.action === "submit-terms") return submitSupplement(p, user, cmd);
    if (cmd.action === "approve-terms") return submitApproval(p, user, cmd);
    return submitGrant(p, user, cmd);
  });
}

export async function customerFundsCommand(
  p: Payload,
  c: QuoteV3CustomerPrincipal,
  raw: unknown,
): Promise<CustomerReceipt> {
  const cmd = parse(parseCustomerFunds, raw);
  if (cmd.action === "submit-payment-evidence")
    return protectedFinance(() => customerPayment(p, { kind: "customer", customer: c }, cmd));
  if (cmd.action === "sign-supplement") return protectedFinance(() => signSupplement(p, c, cmd));
  return protectedFinance(() => submitConsent(p, c, cmd));
}

export function readFinanceReceipt(
  p: Payload,
  actor: Extract<FinancePrincipal, { kind: "staff" }>,
  key: string,
): Promise<FinanceReceipt>;
export function readFinanceReceipt(
  p: Payload,
  actor: Extract<FinancePrincipal, { kind: "customer" }>,
  key: string,
): Promise<CustomerReceipt>;
export function readFinanceReceipt(
  p: Payload,
  actor: FinancePrincipal,
  key: string,
): Promise<SafeReceipt>;
export async function readFinanceReceipt(
  p: Payload,
  actor: FinancePrincipal,
  key: string,
): Promise<SafeReceipt> {
  const operationKey = parse(quoteV3UUID, key);
  return protectedFinance(() =>
    financeStorage(p, true, async (ctx) => {
      const movement = await existingMovement(ctx, actor, operationKey);
      if (movement)
        return actor.kind === "customer" ? customerReceipt(movement) : financeReceipt(movement);
      const payment = await existingPayment(ctx, actor, operationKey);
      if (payment)
        return actor.kind === "customer" ? customerReceipt(payment) : financeReceipt(payment);
      if (actor.kind === "customer") {
        return (await existingConsent(ctx, actor.customer, operationKey)) ?? fail(404);
      }
      return (
        (await existingDay(ctx, actor.user, operationKey)) ??
        (await existingCorrection(ctx, actor.user, operationKey)) ??
        (await existingAllocation(ctx, actor.user, operationKey)) ??
        (await existingApproval(ctx, actor.user, operationKey)) ??
        (await existingProposal(ctx, actor.user, operationKey)) ??
        (await existingGrant(ctx, actor.user, operationKey)) ??
        fail(404)
      );
    }),
  );
}

// Internal receipt lookup only. Outflow mutations remain outside the legacy dispatchers.
export async function readOutflowReceipt(p: Payload, principal: FinancePrincipal, key: string) {
  const operationKey = parse(quoteV3UUID, key);
  return protectedFinance(() =>
    financeStorage(p, true, (ctx) => existingOutflow(ctx, principal, operationKey)),
  );
}

// The original key first proves current access to the receipt. A later state
// is a read of the same attempt, never a renewed instruction to execute.
export async function readRefundAttempt(p: Payload, principal: FinancePrincipal, key: string) {
  const operationKey = parse(quoteV3UUID, key);
  if (principal.kind !== "staff") return fail(403);
  return protectedFinance(() =>
    financeStorage(p, true, async (ctx) => {
      const receipt = await existingOutflow(ctx, principal, operationKey);
      if (receipt.action !== "start-outflow") return fail(404);
      const { rows } =
        await ctx.query(sql`SELECT o.case_id,o.event_id FROM finance_outflows o JOIN finance_events e ON e.id=o.event_id
    WHERE e.actor_kind='staff' AND e.actor_id=${principal.user.id} AND e.operation_key=${operationKey}`);
      if (rows.length !== 1) return fail(404);
      const history = await signedOutflows(ctx, Number(rows[0].case_id));
      const start = history.find((r) => r.event === rows[0].event_id);
      const cmd = start?.cmd;
      if (cmd?.action !== "start-outflow" || cmd.hold.kind !== "refund") return fail(404);
      const status =
        refundStages(history, cmd.hold.approvalID).get(cmd.hold.allocationKey) ?? fail(503);
      return { receipt, attemptKey: cmd.attemptKey, status };
    }),
  );
}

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
import { recheckNativeStaff, type CrmActor } from "../crm/access";
import { currentQuoteV3Customer, type QuoteV3CustomerPrincipal } from "../customer/quote-v3-auth";
import { financeStorage } from "./storage";
import { requireCustomerGrant } from "./grants";
import { fail } from "./receipts";
import { existingGrant, submitGrant, protectedFinance } from "./transaction";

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
    if (cmd.action === "allocate") return submitAllocation(p, user, cmd);
    if (cmd.action === "submit-terms") return submitSupplement(p, user, cmd);
    if (cmd.action === "approve-terms") return submitApproval(p, user, cmd);
    if ("grantRevision" in cmd) return submitGrant(p, user, cmd);
    return financeStorage(p, true, async (ctx) => {
      const actor = await recheckNativeStaff(p, user, ctx.req);
      if (actor.id !== cmd.expectedActorID) return fail(403);
      return fail(503);
    });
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
  return protectedFinance(() =>
    financeStorage(p, true, async (ctx) => {
      const customer = await currentQuoteV3Customer(p, c, ctx.req);
      if (customer.id !== cmd.expectedCustomerID) return fail(403);
      if (cmd.action === "authorize-transfer")
        await requireCustomerGrant(ctx, c, cmd.caseID, cmd.action);
      // Transfer consents have no write path until F11.
      return fail(503);
    }),
  );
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
      const payment = await existingPayment(ctx, actor, operationKey);
      if (payment)
        return actor.kind === "customer" ? customerReceipt(payment) : financeReceipt(payment);
      if (actor.kind === "customer") {
        return (await existingConsent(ctx, actor.customer, operationKey)) ?? fail(404);
      }
      return (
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

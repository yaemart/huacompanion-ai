import { existingApproval, submitApproval } from "./terms";
import type { Payload } from "payload";
import { CrmError } from "../../lib/crm";
import { quoteV3UUID } from "../../lib/quote-v3-contract";
import { parseFinance, parseCustomerFunds } from "../../lib/finance/protocol";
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
  return protectedFinance(() =>
    financeStorage(p, true, async (ctx) => {
      const customer = await currentQuoteV3Customer(p, c, ctx.req);
      if (customer.id !== cmd.expectedCustomerID) return fail(403);
      if (cmd.action === "submit-payment-evidence" || cmd.action === "authorize-transfer")
        await requireCustomerGrant(ctx, c, cmd.caseID, cmd.action);
      // Payment facts and transfer consents have no write path until F08 and F11.
      return fail(503);
    }),
  );
}

export async function readFinanceReceipt(
  p: Payload,
  actor: FinancePrincipal,
  key: string,
): Promise<SafeReceipt> {
  const operationKey = parse(quoteV3UUID, key);
  return protectedFinance(() =>
    financeStorage(p, true, async (ctx) => {
      if (actor.kind === "customer") {
        await currentQuoteV3Customer(p, actor.customer, ctx.req);
        return fail(404);
      }
      return (
        (await existingApproval(ctx, actor.user, operationKey)) ??
        (await existingGrant(ctx, actor.user, operationKey)) ??
        fail(404)
      );
    }),
  );
}

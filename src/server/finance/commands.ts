import { payableCommand } from "./payables";
import { refundCommand } from "./refund-service";
import { parseOutflow, parseOutflowReceipt } from "../../lib/finance/outflow-protocol";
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
import type {
  FinanceReceipt,
  CustomerReceipt,
  SafeReceipt,
  OutflowReceipt,
  SafeOutflowReceipt,
} from "../../lib/finance/types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { CrmActor } from "../crm/access";
import type { QuoteV3CustomerPrincipal } from "../customer/quote-v3-auth";
import { financeStorage } from "./storage";

import { attemptStages, refundStages, signedOutflows } from "./outflow-history";
import { fail } from "./receipts";
import {
  findOutflowReceipt,
  existingOutflow,
  existingGrant,
  submitGrant,
  protectedFinance,
} from "./transaction";

export { payableCommand, refundCommand };
export { previewRefund } from "./refund-service";

export type FinancePrincipal =
  { kind: "staff"; user: CrmActor } | { kind: "customer"; customer: QuoteV3CustomerPrincipal };

function parse<T>(read: (v: unknown) => T, raw: unknown) {
  try {
    return read(raw);
  } catch {
    throw new CrmError("资金请求无效", 400);
  }
}
function isOutflow(raw: unknown) {
  return (
    !!raw && typeof raw === "object" && "protocol" in raw && raw.protocol === "finance-outflow-v1"
  );
}
export async function financeCommand(
  p: Payload,
  user: CrmActor,
  raw: unknown,
): Promise<FinanceReceipt | OutflowReceipt> {
  if (isOutflow(raw)) {
    const cmd = parse(parseOutflow, raw);
    if (!("expectedActorID" in cmd)) return fail(403);
    const principal = { kind: "staff" as const, user };
    const refund =
      "aftercareKey" in cmd || "sourceKey" in cmd || ("hold" in cmd && cmd.hold.kind === "refund");
    return protectedFinance(async () =>
      parseOutflowReceipt(await (refund ? refundCommand : payableCommand)(p, principal, cmd)),
    );
  }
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
): Promise<CustomerReceipt | Pick<SafeOutflowReceipt, "action" | "operationKey" | "resultCode">> {
  if (isOutflow(raw)) {
    const cmd = parse(parseOutflow, raw);
    if (!("expectedCustomerID" in cmd)) return fail(403);
    const { action, operationKey, resultCode } = await refundCommand(
      p,
      { kind: "customer", customer: c },
      cmd,
    );
    return { action, operationKey, resultCode };
  }
  const cmd = parse(parseCustomerFunds, raw);
  if (cmd.action === "submit-payment-evidence")
    return protectedFinance(() => customerPayment(p, { kind: "customer", customer: c }, cmd));
  if (cmd.action === "sign-supplement") return protectedFinance(() => signSupplement(p, c, cmd));
  return protectedFinance(() => submitConsent(p, c, cmd));
}

type Recovery = { digest?: string; attempt?: boolean };
type OutflowProof = NonNullable<Awaited<ReturnType<typeof findOutflowReceipt>>>;
async function attemptView(ctx: DeliveryContext, proof: OutflowProof, refundOnly = false) {
  const { caseID, eventID, receipt } = proof;
  if (receipt.action !== "start-outflow") return fail(404);
  const history = await signedOutflows(ctx, caseID);
  const start = history.find((r) => r.event === eventID)?.cmd;
  if (start?.action !== "start-outflow") return fail(503);
  const { attemptKey, hold } = start;
  if (hold.kind === "refund") {
    const status = refundStages(history, hold.approvalID).get(hold.allocationKey) ?? fail(503);
    return { receipt, attemptKey, status };
  }
  if (refundOnly) return fail(404);
  const last = history.findLast(
    ({ cmd }) => "attemptKey" in cmd && cmd.attemptKey === attemptKey,
  )?.cmd;
  if (!last || !("attemptKey" in last)) return fail(503);
  const status = attemptStages[last.action];
  return { receipt, attemptKey, status };
}

export function readFinanceReceipt(
  p: Payload,
  actor: Extract<FinancePrincipal, { kind: "staff" }>,
  key: string,
): Promise<FinanceReceipt | OutflowReceipt>;
export function readFinanceReceipt(
  p: Payload,
  actor: Extract<FinancePrincipal, { kind: "customer" }>,
  key: string,
): Promise<CustomerReceipt | Pick<SafeOutflowReceipt, "action" | "operationKey" | "resultCode">>;
export function readFinanceReceipt(
  p: Payload,
  actor: FinancePrincipal,
  key: string,
  options?: Recovery,
): Promise<SafeReceipt | SafeOutflowReceipt | Awaited<ReturnType<typeof attemptView>>>;
export async function readFinanceReceipt(
  p: Payload,
  actor: FinancePrincipal,
  key: string,
  options: Recovery = {},
) {
  const operationKey = parse(quoteV3UUID, key);
  if (options.attempt && actor.kind !== "staff") return fail(403);
  if (options.digest !== undefined && !/^[a-f0-9]{64}$/.test(options.digest)) return fail(400);
  return protectedFinance(() =>
    financeStorage(p, true, async (ctx) => {
      const proof = await findOutflowReceipt(ctx, actor, operationKey);
      if (proof) {
        // A key can locate a receipt. Following an execution also requires the
        // exact original start intent, never a new or reconstructed instruction.
        if (options.attempt && options.digest === undefined) return fail(400);
        if (options.digest !== undefined && options.digest !== proof.digest) return fail(409);
        return options.attempt ? attemptView(ctx, proof) : proof.receipt;
      }
      if (options.attempt || options.digest !== undefined) return fail(404);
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

// Domain-specific lookup retained for internal callers.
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
      const proof = (await findOutflowReceipt(ctx, principal, operationKey)) ?? fail(404);
      return attemptView(ctx, proof, true);
    }),
  );
}

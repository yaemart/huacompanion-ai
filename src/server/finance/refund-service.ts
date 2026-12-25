import { reverseOutflow, previewRecovery, type Reversal } from "./outflow-reversals";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { CrmError } from "../../lib/crm";
import { digestOutflow } from "../../lib/finance/digest";
import { parseOutflow } from "../../lib/finance/outflow-protocol";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { FinancePrincipal } from "./commands";
import { authorizeOutflow } from "./outflow-access";
import { signedOutflows } from "./outflow-history";
import { paymentActor } from "./payment-scope";
import { fail } from "./receipts";
import { readAssessment } from "./refund-assessment";
import { refundBasis, type RefundCommand } from "./refund-basis";
import { recordRefund, refundRecord } from "./refund-plan";
import { financeStorage } from "./storage";
import { withTermReceipt } from "./term-receipts";
import { existingOutflow, prepareFinanceWrite, protectedFinance } from "./transaction";
import { reserveRefund, cancelRefund, type HoldCommand } from "./refund-holds";
import { startAttempt, resolveAttempt, type AttemptCommand } from "./outflow-attempts";

function parse(raw: unknown): RefundCommand | HoldCommand | AttemptCommand | Reversal {
  try {
    const cmd = parseOutflow(raw);
    if (
      "sourceKey" in cmd ||
      "aftercareKey" in cmd ||
      ("hold" in cmd && cmd.hold.kind === "refund")
    )
      return cmd;
  } catch {
    throw new CrmError("退款请求无效", 400);
  }
  return fail(403);
}

export async function previewRefund(p: Payload, principal: FinancePrincipal, raw: unknown) {
  const cmd = parse(raw);
  if ("hold" in cmd || cmd.action === "approve-refund") return fail(403);
  return protectedFinance(() =>
    financeStorage(p, true, async (ctx) => {
      const scope = await authorizeOutflow(ctx, principal, cmd);
      if ("sourceKey" in cmd) return previewRecovery(ctx, scope, cmd);
      return (await refundBasis(ctx, cmd)).digest;
    }),
  );
}

export async function refundCommand(
  p: Payload,
  principal: FinancePrincipal,
  raw: unknown,
  evidence?: unknown,
) {
  const cmd = parse(raw);
  const read = async (ctx: DeliveryContext) => {
    const actor = await paymentActor(ctx, principal);
    const { rows } = await ctx.query(sql`SELECT id,action,input_digest FROM finance_events
     WHERE actor_kind=${principal.kind} AND actor_id=${actor} AND operation_key=${cmd.operationKey}`);
    if (!rows.length) return null;
    if (rows[0].action !== cmd.action) return fail(409);
    const result = await existingOutflow(ctx, principal, cmd.operationKey);
    if (rows[0].input_digest !== digestOutflow(cmd)) return fail(409);
    const review = readAssessment(ctx, cmd, evidence);
    if (review) {
      const row = (await signedOutflows(ctx, cmd.caseID)).find((r) => r.event === rows[0].id);
      if (!row || refundRecord(row).review?.signature !== review.signature) return fail(409);
    }
    return result;
  };
  return protectedFinance(() =>
    withTermReceipt(p, read, async (ctx) => {
      await prepareFinanceWrite(ctx);
      const scope = await authorizeOutflow(ctx, principal, cmd);
      const review = readAssessment(ctx, cmd, evidence);
      const result =
        "sourceKey" in cmd
          ? await reverseOutflow(ctx, scope, cmd)
          : cmd.action === "start-outflow"
            ? await startAttempt(ctx, scope, cmd)
            : "attemptKey" in cmd
              ? await resolveAttempt(ctx, scope, cmd)
              : cmd.action === "approve-refund"
                ? await reserveRefund(ctx, scope, cmd)
                : cmd.action === "cancel-outflow"
                  ? await cancelRefund(ctx, scope, cmd)
                  : await recordRefund(ctx, scope, cmd, review);
      // Check the sealed write and live permissions once more before committing this session.
      const verified = await read(ctx);
      if (!verified || JSON.stringify(result) !== JSON.stringify(verified)) return fail(503);
      return result;
    }),
  );
}

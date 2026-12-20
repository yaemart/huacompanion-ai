import { isDeepStrictEqual } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { digestCommand } from "../../lib/finance/digest";
import { normalizeReference, referenceVersion } from "../../lib/finance/reference";
import { customerReceipt, financeReceipt } from "../../lib/finance/protocol";
import type { FinanceReceipt, VerifyPayment } from "../../lib/finance/types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { FinancePrincipal } from "./commands";
import { fail } from "./receipts";
import {
  checkPayment,
  completePayment,
  parsePayment,
  paymentEvent,
  type PaymentAction,
  type Hint,
  type Registration,
  type Review,
} from "./payment-receipts";
import { paymentActor, paymentContract, paymentScope, original } from "./payment-scope";
import { withTermReceipt as withReceipt } from "./term-receipts";

type StaffPayment = Registration | Review;
type Context = DeliveryContext;
type StaffContext = Context & { principal: Extract<FinancePrincipal, { kind: "staff" }> };

function reference(channel: string, raw: string) {
  try {
    return normalizeReference(channel, raw);
  } catch {
    return null;
  }
}

async function evidence(ctx: Context, cmd: Hint | Registration | VerifyPayment) {
  const e = cmd.evidence;
  const { rows } =
    await ctx.query(sql`SELECT settlement FROM finance_payment_evidence WHERE reference=${e.reference}
    AND source=${e.source} AND content_digest=${e.contentDigest} AND case_id=${cmd.caseID}
    ${cmd.action === "submit-payment-evidence" ? sql`AND customer_id=${cmd.expectedCustomerID}` : sql``}`);
  if (rows.length !== 1) return fail(404);
  return rows[0].settlement;
}

async function priorAttempt(ctx: Context, cmd: Registration, key: string) {
  const where = sql`channel=${cmd.channel} AND merchant_account_id=${cmd.merchantAccountID} AND direction=${cmd.direction} AND normalized=${key}`;
  if (
    (await ctx.query(sql`SELECT 1 FROM finance_payment_roots WHERE ${where} FOR UPDATE`)).rows
      .length
  )
    return fail(409);
  const { rows } =
    await ctx.query(sql`SELECT p.id,r.verified FROM finance_payments p LEFT JOIN finance_payment_reviews r ON r.payment_id=p.id
    WHERE p.case_id=${cmd.caseID} AND p.normalized=${key} AND p.command->>'channel'=${cmd.channel}
    AND (p.command->>'merchantAccountID')::integer=${cmd.merchantAccountID} AND p.command->>'direction'=${cmd.direction}
    ORDER BY p.id DESC LIMIT 1 FOR UPDATE OF p`);
  if (!rows.length) return null;
  if (rows[0].verified !== false) return fail(409);
  return Number(rows[0].id);
}

async function register(ctx: Context, principal: FinancePrincipal, cmd: Hint | Registration) {
  const { teamID, quoteID } = await paymentScope(ctx, principal, cmd, true);
  await paymentContract(ctx, cmd.caseID, quoteID);
  await evidence(ctx, cmd);
  if (
    !(await ctx.query(sql`SELECT 1 WHERE ${cmd.occurredAt}::timestamptz<=clock_timestamp()`)).rows
      .length
  )
    return fail(409);
  const normalized =
    cmd.action === "register-payment" ? reference(cmd.channel, cmd.reference) : null;
  const previous =
    cmd.action === "register-payment" && normalized
      ? await priorAttempt(ctx, cmd, normalized)
      : null;
  const event = await paymentEvent(ctx, cmd);
  const { rows } =
    await ctx.query(sql`INSERT INTO finance_payments(case_id,team_id,quote_id,event_id,command,evidence,normalized,normalization_version,previous_id)
    VALUES(${cmd.caseID},${teamID},${quoteID},${event},${JSON.stringify(cmd)}::jsonb,${cmd.evidence.reference},
      ${normalized},${normalized ? referenceVersion : null},${previous}) RETURNING id`);
  return completePayment(ctx, cmd, Number(rows[0].id), event);
}

async function reviewTarget(ctx: StaffContext, cmd: Review) {
  const { teamID, quoteID, revision } = await paymentScope(ctx, ctx.principal, cmd, true);
  const record = await original(ctx, ctx.principal, cmd, teamID);
  if (revision !== cmd.expectedCaseRevision) return fail(409);
  if (
    (await ctx.query(sql`SELECT 1 FROM finance_payment_reviews WHERE payment_id=${cmd.objectID}`))
      .rows.length
  )
    return fail(409);
  return { ...record, currentQuote: quoteID };
}

async function decision(ctx: Context, cmd: Review) {
  const event = await paymentEvent(ctx, cmd);
  await ctx.query(sql`INSERT INTO finance_payment_reviews(payment_id,event_id,command,verified)
    VALUES(${cmd.objectID},${event},${JSON.stringify(cmd)}::jsonb,${cmd.action === "verify-payment"})`);
  return event;
}

export async function verifyPayment(
  ctx: StaffContext,
  cmd: VerifyPayment,
): Promise<FinanceReceipt> {
  const { registration: r, quoteID, currentQuote, normalized } = await reviewTarget(ctx, cmd);
  if (!normalized || quoteID !== currentQuote || normalized !== reference(r.channel, r.reference))
    return fail(409);
  const terms = await paymentContract(ctx, cmd.caseID, quoteID, r);
  if (!terms) return fail(409);
  const proof = await evidence(ctx, cmd);
  // Only the fixture bank has a reviewed normalization and settlement format.
  if (
    !proof ||
    typeof proof !== "object" ||
    !("reference" in proof) ||
    typeof proof.reference !== "string" ||
    cmd.evidence.source !== (r.payee.kind === "company" ? "bank" : "provider") ||
    reference(r.channel, proof.reference) !== normalized ||
    !isDeepStrictEqual(proof, {
      channel: r.channel,
      merchantAccountID: r.merchantAccountID,
      direction: r.direction,
      reference: proof.reference,
      payerRef: r.payerRef,
      occurredAt: r.occurredAt,
      currency: r.currency,
      amountMinor: r.amountMinor,
      payee: r.payee,
    })
  )
    return fail(409);
  const event = await decision(ctx, cmd);
  const { rows } = await ctx.query(sql`INSERT INTO finance_payment_roots
    (payment_id,verified,channel,merchant_account_id,direction,normalized,normalization_version,amount_minor,currency,evidence)
    VALUES(${cmd.objectID},true,${r.channel},${r.merchantAccountID},${r.direction},${normalized},${referenceVersion},
      ${r.amountMinor},${r.currency},${cmd.evidence.reference}) ON CONFLICT DO NOTHING RETURNING id`);
  if (!rows.length) return fail(409);
  await ctx.query(sql`INSERT INTO finance_payment_assignments(root_id,payment_id,case_id,quote_id,terms_id)
    VALUES(${rows[0].id},${cmd.objectID},${cmd.caseID},${quoteID},${terms})`);
  return financeReceipt(await completePayment(ctx, cmd, cmd.objectID, event));
}

export async function existingPayment(
  ctx: Context,
  principal: FinancePrincipal,
  key: string,
  input?: PaymentAction,
) {
  const id = await paymentActor(ctx, principal);
  if (
    input &&
    id !== ("expectedActorID" in input ? input.expectedActorID : input.expectedCustomerID)
  )
    return fail(403);
  const { rows } =
    await ctx.query(sql`SELECT e.id,p.id AS payment_id,p.team_id,coalesce(r.command,p.command) AS command
    FROM finance_events e LEFT JOIN finance_payment_reviews r ON r.event_id=e.id
    LEFT JOIN finance_payments p ON p.event_id=e.id OR p.id=r.payment_id
    WHERE e.actor_kind=${principal.kind} AND e.actor_id=${id} AND e.operation_key=${key}`);
  if (!rows.length) return null;
  const row = rows[0];
  if (!row.payment_id) return input ? fail(409) : null;
  const cmd = parsePayment(row.command, principal.kind === "customer");
  const { teamID } = await paymentScope(ctx, principal, cmd, false);
  if (teamID !== row.team_id) return fail(404);
  if ("paymentDigest" in cmd) await original(ctx, principal, cmd, teamID);
  if (input && digestCommand(input) !== digestCommand(cmd)) return fail(409);
  return checkPayment(ctx, cmd, Number(row.payment_id), Number(row.id));
}

export function staffPayment(p: Payload, principal: StaffContext["principal"], cmd: StaffPayment) {
  return withReceipt(
    p,
    async (ctx) => {
      const prior = await existingPayment(ctx, principal, cmd.operationKey, cmd);
      return prior ? financeReceipt(prior) : null;
    },
    async (ctx) => {
      if (cmd.action === "register-payment")
        return financeReceipt(await register(ctx, principal, cmd));
      const scoped = { ...ctx, principal };
      if (cmd.action === "verify-payment") return verifyPayment(scoped, cmd);
      await reviewTarget(scoped, cmd);
      const event = await decision(ctx, cmd);
      return financeReceipt(await completePayment(ctx, cmd, cmd.objectID, event));
    },
  );
}

export function customerPayment(
  p: Payload,
  principal: Extract<FinancePrincipal, { kind: "customer" }>,
  cmd: Hint,
) {
  return withReceipt(
    p,
    async (ctx) => {
      const prior = await existingPayment(ctx, principal, cmd.operationKey, cmd);
      return prior ? customerReceipt(prior) : null;
    },
    async (ctx) => customerReceipt(await register(ctx, principal, cmd)),
  );
}

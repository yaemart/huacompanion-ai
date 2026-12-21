import { bindAmendment, persistAmendment } from "./amendment";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { digestCommand, digestTerms } from "../../lib/finance/digest";
import { customerReceipt, parseCustomerFunds } from "../../lib/finance/protocol";
import { parseQuoteV3Confirm } from "../../lib/quote-v3-protocol";
import type { QuoteV3ConfirmIntent } from "../../lib/quote-v3-types";
import { accessTrack, hasBusinessCapability } from "../customer/access-read";
import { currentQuoteV3Customer, type QuoteV3CustomerPrincipal } from "../customer/quote-v3-auth";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { nativeConfirmation } from "../business/quote-v3-receipts";
import { firstFixedDeadline, historicalContract } from "./historical";
import { fail, rejectOtherAction } from "./receipts";
import { prepareFinanceWrite } from "./transaction";
import { requireApprovedTerms, type ApprovedTerms } from "./terms";
import { bindingSignature, verifiedBinding, type TermsBinding } from "./binding";
import { recordTermEvent, verifyTermEvent, withTermReceipt, type Consent } from "./term-receipts";

type Joint = Extract<QuoteV3ConfirmIntent, { confirmationVersion: 3 }>;
type Intent = Joint | Consent;
export type NativeDecision = Readonly<{ kind: "native-confirmation" }>;
const amendments = new WeakMap<
  NativeDecision,
  { ctx: DeliveryContext; principal: QuoteV3CustomerPrincipal; actionID: number }
>();
export function signAmendment(
  ctx: DeliveryContext,
  principal: QuoteV3CustomerPrincipal,
  actionID: number,
  approval: ApprovedTerms,
) {
  const token = Object.freeze({ kind: "native-confirmation" as const });
  amendments.set(token, { ctx, principal, actionID });
  return bindAmendment(ctx, token, approval);
}
const decisions = new WeakMap<
  NativeDecision,
  {
    ctx: DeliveryContext;
    principal: QuoteV3CustomerPrincipal;
    intent: Intent;
    confirmation: number;
  }
>();

async function authority(
  ctx: DeliveryContext,
  principal: QuoteV3CustomerPrincipal,
  caseID: number,
  expected: number,
) {
  const { p, req } = ctx;
  const current = await currentQuoteV3Customer(p, principal, req);
  if (current.id !== expected) return fail(403);
  if (
    (await accessTrack(p, current.id, req)) !== "v1" ||
    !(await hasBusinessCapability(
      p,
      current.id,
      { kind: "service-case", id: caseID },
      "confirm-quote",
      req,
    ))
  )
    return fail(404);
}

function matches(approval: ApprovedTerms, cmd: Intent) {
  if (approval.envelope !== cmd.envelopeDigest || cmd.agree !== true) return fail(409);
  if (cmd.action === "confirm") {
    if (
      approval.supplement ||
      cmd.quote !== approval.terms.quoteID ||
      cmd.jointDigest !== approval.jointDigest ||
      cmd.expectedQuoteFingerprint !== approval.terms.contractFingerprint
    )
      return fail(409);
  } else if (
    !approval.supplement ||
    cmd.objectID !== approval.id ||
    cmd.termsVersion !== approval.version ||
    cmd.expectedRevision !== approval.version ||
    cmd.approvalID !== approval.approvalEvent ||
    cmd.termsDigest !== digestTerms(approval.terms) ||
    cmd.effectiveFingerprint !== approval.terms.effectiveFingerprint
  )
    return fail(409);
}

async function capture(
  ctx: DeliveryContext,
  principal: QuoteV3CustomerPrincipal,
  intent: Intent,
  confirmation: number,
  approval: ApprovedTerms,
) {
  const token = Object.freeze({ kind: "native-confirmation" as const });
  decisions.set(token, { ctx, principal, intent, confirmation });
  return signTermsInTransaction(ctx, approval, token);
}

export async function signTermsInTransaction(
  ctx: DeliveryContext,
  approval: ApprovedTerms,
  decision: NativeDecision,
): Promise<TermsBinding> {
  const amended = amendments.get(decision);
  if (amended) {
    amendments.delete(decision);
    if (amended.ctx !== ctx) return fail(403);
    await prepareFinanceWrite(ctx);
    const customer = await currentQuoteV3Customer(ctx.p, amended.principal, ctx.req);
    await authority(ctx, amended.principal, approval.terms.caseID, customer.id);
    return persistAmendment(ctx, approval, amended.principal, amended.actionID);
  }
  const source = decisions.get(decision);
  if (!source || source.ctx !== ctx) return fail(403);
  decisions.delete(decision);
  await prepareFinanceWrite(ctx);
  const { intent, confirmation, principal } = source;
  const customerID = intent.expectedCustomerID;
  await authority(ctx, principal, approval.terms.caseID, customerID);
  matches(approval, intent);
  const key = intent.action === "confirm" ? intent.key : intent.operationKey;
  const financeEvent =
    intent.action === "sign-supplement"
      ? await recordTermEvent(ctx, intent, approval.id, approval.version, approval.envelope)
      : null;
  const { rows } = await ctx.query(
    sql`SELECT (extract(epoch FROM clock_timestamp())*1000)::bigint ms`,
  );
  const binding = {
    termsID: approval.id,
    quoteID: approval.terms.quoteID,
    confirmation,
    customerID,
    key,
    financeEvent,
    envelope: approval.envelope,
    signedAt: Number(rows[0].ms),
    command: intent,
  };
  const signature = await bindingSignature(ctx, binding);
  const signedAt = new Date(binding.signedAt).toISOString();
  const cutoff = approval.supplement ? firstFixedDeadline(approval.terms) : null;
  const stored = await ctx.query(sql`INSERT INTO finance_term_bindings
    (terms_id,quote_id,confirmation_event,customer_id,operation_key,finance_event,command,envelope,signed_at,signature)
    SELECT ${approval.id},${binding.quoteID},${confirmation},${customerID},${key},${financeEvent},
      ${JSON.stringify(intent)}::jsonb,${approval.envelope},${signedAt}::timestamptz,${signature}
    WHERE greatest(clock_timestamp(),${signedAt}::timestamptz)
      < least(${approval.expiresAt}::timestamptz,${cutoff ?? approval.expiresAt}::timestamptz)
    ON CONFLICT DO NOTHING RETURNING terms_id`);
  if (!stored.rows.length) return fail(409);
  return verifiedBinding(ctx, binding.quoteID, confirmation);
}

export async function signJoint(ctx: DeliveryContext, proof: object) {
  const { principal, canonical, output } = nativeConfirmation(ctx.p, ctx.req, proof);
  const cmd = parseQuoteV3Confirm(JSON.parse(canonical));
  if (cmd.confirmationVersion !== 3) return fail(409);
  const approval = await requireApprovedTerms(ctx, output.case, cmd.expectedQuoteFingerprint);
  return capture(ctx, principal, cmd, output.eventID, approval);
}

function publicResult(cmd: Consent) {
  return customerReceipt({
    action: cmd.action,
    operationKey: cmd.operationKey,
    objectID: cmd.objectID,
    revision: cmd.termsVersion,
    resultCode: "recorded",
  });
}

export async function existingConsent(
  ctx: DeliveryContext,
  principal: QuoteV3CustomerPrincipal,
  key: string,
  input?: Consent,
) {
  const customer = await currentQuoteV3Customer(ctx.p, principal, ctx.req);
  if (input && customer.id !== input.expectedCustomerID) return fail(403);
  const { rows } =
    await ctx.query(sql`SELECT b.quote_id,b.confirmation_event,t.case_id,b.finance_event
    FROM finance_term_bindings b JOIN finance_terms t ON t.id=b.terms_id WHERE b.customer_id=${customer.id} AND b.operation_key=${key}`);
  if (!rows.length) {
    if (input) await rejectOtherAction(ctx, "customer", customer.id, key, input.action);
    return null;
  }
  const row = rows[0];
  await authority(ctx, principal, Number(row.case_id), customer.id);
  if (!row.finance_event) return input ? fail(409) : null;
  const binding = await verifiedBinding(ctx, Number(row.quote_id), Number(row.confirmation_event));
  const cmd = parseCustomerFunds(binding.command);
  if (cmd.action !== "sign-supplement" || !binding.financeEvent) return fail(503);
  await verifyTermEvent(
    ctx,
    cmd,
    binding.termsID,
    cmd.termsVersion,
    binding.envelope,
    binding.financeEvent,
  );
  if (input && digestCommand(input) !== digestCommand(cmd)) return fail(409);
  return publicResult(cmd);
}

export function signSupplement(p: Payload, principal: QuoteV3CustomerPrincipal, cmd: Consent) {
  return withTermReceipt(
    p,
    (ctx) => existingConsent(ctx, principal, cmd.operationKey, cmd),
    async (ctx) => {
      await authority(ctx, principal, cmd.caseID, cmd.expectedCustomerID);
      const approval = await requireApprovedTerms(ctx, cmd.caseID, cmd.effectiveFingerprint);
      matches(approval, cmd);
      const { confirmation } = await historicalContract(
        ctx,
        approval.terms,
        cmd.expectedCaseRevision,
      );
      await capture(ctx, principal, cmd, confirmation, approval);
      return publicResult(cmd);
    },
  );
}

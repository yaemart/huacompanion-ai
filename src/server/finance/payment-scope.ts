import { sql } from "@payloadcms/db-postgres";
import { isOperator, relationID } from "../../cms/access";
import { digestCommand } from "../../lib/finance/digest";
import { parseTerms } from "../../lib/finance/terms";
import { validateQuoteV3Stored } from "../../lib/quote-v3-contract";
import { recheckNativeStaff } from "../crm/access";
import { currentQuoteV3Customer } from "../customer/quote-v3-auth";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { deliveryEvidence } from "../delivery/pending-evidence";
import { effectiveContract } from "../delivery/effective-contract";
import { verifiedBinding } from "./binding";
import type { FinancePrincipal } from "./commands";
import { requireBoundGrant, requireCustomerGrant, requireStaffGrant, reviewPayees } from "./grants";
import { fail } from "./receipts";
import {
  checkPayment,
  parsePayment,
  type PaymentAction,
  type Registration,
  type Review,
} from "./payment-receipts";
import { requiresTerms } from "./terms-scope";

export async function paymentActor(ctx: DeliveryContext, principal: FinancePrincipal) {
  const { p, req } = ctx;
  return principal.kind === "staff"
    ? (await recheckNativeStaff(p, principal.user, req)).id
    : (await currentQuoteV3Customer(p, principal.customer, req)).id;
}

export async function paymentScope(
  ctx: DeliveryContext,
  principal: FinancePrincipal,
  cmd: PaymentAction,
  write: boolean,
) {
  const { p, req } = ctx;
  const customer = cmd.action === "submit-payment-evidence";
  if (principal.kind === "customer" && customer) {
    const c = await requireCustomerGrant(ctx, principal.customer, cmd.caseID, cmd.action);
    if (c.id !== cmd.expectedCustomerID) return fail(403);
  } else if (principal.kind === "staff" && !customer) {
    if ((await paymentActor(ctx, principal)) !== cmd.expectedActorID) return fail(403);
  } else return fail(403);
  const { rows } =
    await ctx.query(sql`SELECT i.owner_id,i.team_id,c.revision,c.accepted_quote_id FROM service_cases c
    JOIN inquiries i ON i.id=c.inquiry_id WHERE c.id=${cmd.caseID} ${ctx.readOnly ? sql`` : sql`FOR UPDATE OF c,i`}`);
  const row = rows[0];
  if (!row?.team_id) return fail(404);
  const teamID = Number(row.team_id);
  if (principal.kind === "staff") {
    const user = await recheckNativeStaff(p, principal.user, req);
    if (relationID(user.team) !== teamID) return fail(404);
    if (cmd.action === "register-payment") {
      if (!isOperator(user) || row.owner_id !== user.id) return fail(403);
      await requireBoundGrant(ctx, user.id, {
        teamID,
        caseID: cmd.caseID,
        capability: cmd.action,
        payee: cmd.payee,
      });
    }
  }
  const revision = Number(row.revision);
  if (!("paymentDigest" in cmd)) {
    if (!(await requiresTerms(p, req, cmd.caseID))) return fail(503);
    if (write && revision !== cmd.expectedCaseRevision) return fail(409);
  }
  return { teamID, quoteID: Number(row.accepted_quote_id), revision };
}

export async function original(
  ctx: DeliveryContext,
  principal: FinancePrincipal,
  cmd: Review,
  teamID: number,
) {
  if (principal.kind !== "staff") return fail(403);
  const payees = await reviewPayees(ctx, principal.user, teamID, cmd.caseID);
  const { rows } = await ctx.query(sql`SELECT p.* FROM finance_payments p WHERE p.id=${cmd.objectID}
    AND p.case_id=${cmd.caseID} AND p.team_id=${teamID} AND p.command->>'action'='register-payment'
    AND coalesce((p.command->'payee'->>'id')::integer,0)=ANY(${"{" + payees.join(",") + "}"}::integer[])`);
  const row = rows[0];
  if (!row) return fail(404);
  const registration = parsePayment(row.command, false);
  if (registration.action !== "register-payment") return fail(503);
  await requireStaffGrant(
    ctx,
    principal.user,
    { caseID: cmd.caseID, teamID, payee: registration.payee, capability: "verify-payment" },
    registration.expectedActorID,
  );
  await checkPayment(ctx, registration, cmd.objectID, Number(row.event_id));
  if (cmd.expectedRevision !== 1 || cmd.paymentDigest !== digestCommand(registration))
    return fail(409);
  return { registration, quoteID: Number(row.quote_id), normalized: row.normalized };
}

// A pending report can predate a plan. Only an independently verified, signed current
// contract can acquire funds. A replacement quote cannot inherit an older report.
export async function paymentContract(
  ctx: DeliveryContext,
  caseID: number,
  quoteID: number,
  registration?: Registration,
) {
  const { p, req } = ctx;
  const c = await p.findByID({ collection: "service-cases", id: caseID, depth: 0, req });
  const evidence = await deliveryEvidence(p, req, [c]);
  if (evidence.unverifiable.has(caseID)) return fail(503);
  const source = evidence.sources.get(caseID);
  if (!source || source.quote.id !== quoteID) return fail(409);
  if (!registration) return;
  const q = validateQuoteV3Stored(source.quote);
  const current = await effectiveContract(ctx, q);
  const { rows } =
    await ctx.query(sql`SELECT t.plan FROM finance_term_bindings b JOIN finance_terms t ON t.id=b.terms_id
    WHERE b.quote_id=${quoteID} AND t.case_id=${caseID}`);
  if (!rows.length) return fail(409);
  const binding = await verifiedBinding(ctx, quoteID, source.confirmationEventID);
  const plan = parseTerms(rows[0].plan);
  const payee = registration.payee;
  if (
    current.fingerprint !== plan.effectiveFingerprint ||
    current.paused.size ||
    plan.currency !== registration.currency ||
    !plan.lines.some(
      (line) =>
        line.amountMinor > 0 &&
        (payee.kind === "company"
          ? line.payee.kind === "company"
          : line.payee.kind === "provider" && line.payee.id === payee.id),
    )
  )
    return fail(409);
  return binding.termsID;
}

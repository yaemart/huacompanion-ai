import { sql } from "@payloadcms/db-postgres";
import { relationID } from "../../cms/access";
import type { OutflowCommand } from "../../lib/finance/types";
import { recheckNativeStaff } from "../crm/access";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { readBalances, type LedgerState } from "./balances";
import type { FinancePrincipal } from "./commands";
import {
  eligibleForGrant,
  service,
  staffPayees,
  requireBoundGrant,
  customerGrant,
  requireCustomerGrant,
} from "./grants";
import { signedOutflows, type SignedOutflow } from "./outflow-history";
import { independentOutflowRole, outflowChain } from "./outflow-roles";
import { fail } from "./receipts";
import { assertFinanceOwner } from "./storage";

export type OutflowScope = {
  caseID: number;
  teamID: number;
  termsID: number;
  actorID: number;
  kind: FinancePrincipal["kind"];
  action: OutflowCommand["action"];
  payee: LedgerState["payments"][number]["payee"];
};

// A settlement grant covers the company's own obligations in this case only.
// Maturity, disputes and available amounts belong to the later reservation step.
async function settlementScope(
  ctx: DeliveryContext,
  cmd: OutflowCommand,
  rows: SignedOutflow[],
  termsID: number,
) {
  if (cmd.action !== "propose-settlement" && cmd.action !== "approve-settlement") return;
  for (const entry of cmd.entries) {
    const result =
      await ctx.query(sql`SELECT event_id FROM finance_payables WHERE payable_id=${entry.payableID}
      AND case_id=${cmd.caseID} AND beneficiary=${cmd.beneficiaryRef} AND currency=${entry.currency}`);
    const source = rows.find((r) => r.event === result.rows[0]?.event_id);
    if (
      !source ||
      source.facts.header.terms_id !== termsID ||
      source.cmd.action !== "propose-payable" ||
      source.cmd.beneficiaryRef !== cmd.beneficiaryRef ||
      source.cmd.currency !== entry.currency
    )
      return fail(404);
  }
}

export async function sourcePayee(
  ctx: DeliveryContext,
  state: LedgerState,
  cmd: OutflowCommand,
  chain: SignedOutflow[],
  replay: boolean,
) {
  const target = "sourceKey" in cmd ? chain.find((r) => r.event === cmd.originalEventID)?.cmd : cmd;
  const hold = target && "hold" in target && target.hold.kind === "refund" ? target.hold : null;
  if ("sourceKey" in cmd && (!hold || target?.action !== "verify-outflow")) return fail(404);
  const refund =
    "aftercareKey" in cmd
      ? cmd
      : chain.find(
          (r) => r.cmd.action === "approve-refund" && (!hold || r.event === hold.approvalID),
        )?.cmd;
  const currency = state.source.plan.currency;
  if (
    ("currency" in cmd && cmd.currency !== currency) ||
    ("hold" in cmd && cmd.hold.currency !== currency) ||
    ("entries" in cmd && cmd.entries.some((e) => e.currency !== currency))
  )
    return fail(404);
  if (!refund || !("aftercareKey" in refund)) return { kind: "company" as const };
  let payee: OutflowScope["payee"] | undefined;
  // outflowChain already matched the hold against the signed approval. A released
  // sibling may since have been reallocated and must not strand this attempt.
  for (const entry of refund.entries) {
    if (hold && entry.allocationKey !== hold.allocationKey) continue;
    const { rows } = await ctx.query(
      sql`SELECT root_id,payment_id,payer_ref,evidence_event,customer_id FROM finance_payer_proofs WHERE payment_key=${entry.paymentKey}`,
    );
    const proof = rows[0];
    const payment = state.payments.find((p) => p.rootID === proof?.root_id);
    if (
      !payment ||
      payment.id !== proof.payment_id ||
      payment.payerRef !== proof.payer_ref ||
      payment.evidenceEventID !== proof.evidence_event ||
      payment.currency !== entry.currency ||
      ("expectedCustomerID" in cmd && cmd.expectedCustomerID !== proof.customer_id)
    )
      return fail(404);
    if (entry.kind === "installment") {
      const detail = payment.details.get(entry.allocationKey);
      if (
        detail?.installmentID !== entry.installmentID ||
        !state.installments.some(
          (i) =>
            i.installmentID === entry.installmentID &&
            i.lineId === entry.lineId &&
            i.sourceVersion === entry.sourceVersion,
        )
      )
        return fail(404);
    } else if (
      payment.details.has(entry.allocationKey) ||
      (!replay && !payment.surplus.has(entry.allocationKey) && payment.unallocated <= 0n)
    )
      return fail(404);
    const source = payment.payee;
    if (
      payee &&
      (payee.kind !== source.kind ||
        (payee.kind === "provider" && source.kind === "provider" && payee.id !== source.id))
    )
      return fail(404);
    payee = source;
  }
  return payee ?? fail(404);
}

async function authority(ctx: DeliveryContext, principal: FinancePrincipal, cmd: OutflowCommand) {
  await assertFinanceOwner(ctx);
  if ("expectedCustomerID" in cmd) {
    if (principal.kind !== "customer") return fail(403);
    const user = await requireCustomerGrant(ctx, principal.customer, cmd.caseID, "view-funds");
    if (user.id !== cmd.expectedCustomerID) return fail(403);
    await customerGrant(ctx, user.id, cmd.caseID, cmd.action);
    return { ...(await service(ctx, cmd.caseID)), payees: null };
  }
  if (principal.kind !== "staff") return fail(403);
  const user = await recheckNativeStaff(ctx.p, principal.user, ctx.req);
  if (user.id !== cmd.expectedActorID) return fail(403);
  const team = relationID(user.team);
  if (!team) return fail(404);
  const scope = await service(ctx, cmd.caseID, team);
  if (
    !eligibleForGrant(user, cmd.action) ||
    (cmd.action === "request-refund-for-case" && scope.owner !== user.id)
  )
    return fail(403);
  const payees = await staffPayees(ctx, Number(user.id), team, cmd.caseID, cmd.action);
  if (!payees.length) return fail(403);
  return { ...scope, payees };
}

// A receipt is authorized against the history preceding its own event, with today's grants.
async function resolve(
  ctx: DeliveryContext,
  principal: FinancePrincipal,
  cmd: OutflowCommand,
  prior?: SignedOutflow[],
) {
  const { team, revision, payees } = await authority(ctx, principal, cmd);
  const { caseID, action } = cmd;
  const state = await readBalances(ctx, caseID);
  if (state.status !== "known") return fail(503);
  const { source } = state;
  const rows = prior ?? (await signedOutflows(ctx, caseID));
  const chain = outflowChain(rows, cmd, source.termsID);
  await settlementScope(ctx, cmd, rows, source.termsID);
  const payee = await sourcePayee(ctx, state, cmd, chain, prior !== undefined);
  if (payees && !payees.includes(payee.kind === "company" ? 0 : payee.id)) return fail(404);
  if (cmd.objectID !== null && chain.at(-1)?.facts.header.revision !== cmd.expectedRevision)
    return fail(409);
  const version = prior ? source.versions.find((v) => v.version === cmd.termsVersion) : source;
  if (
    !version ||
    version.version !== cmd.termsVersion ||
    version.digest !== cmd.termsDigest ||
    version.plan.effectiveFingerprint !== cmd.effectiveFingerprint ||
    (!prior && revision !== cmd.expectedCaseRevision)
  )
    return fail(409);
  if ("expectedActorID" in cmd) {
    await requireBoundGrant(ctx, cmd.expectedActorID, {
      caseID,
      teamID: team,
      payee,
      capability: cmd.action,
    });
    await independentOutflowRole(ctx, cmd, chain);
  }
  return {
    caseID,
    teamID: team,
    termsID: source.termsID,
    actorID: "expectedActorID" in cmd ? cmd.expectedActorID : cmd.expectedCustomerID,
    kind: principal.kind,
    action,
    payee,
  };
}

export async function authorizeOutflow(
  ctx: DeliveryContext,
  principal: FinancePrincipal,
  cmd: OutflowCommand,
): Promise<OutflowScope> {
  return resolve(ctx, principal, cmd);
}

export async function authorizeOutflowReceipt(
  ctx: DeliveryContext,
  principal: FinancePrincipal,
  caseID: number,
  event: number,
) {
  const rows = await signedOutflows(ctx, caseID);
  const index = rows.findIndex((row) => row.event === event);
  const row = rows[index] ?? fail(404);
  await resolve(ctx, principal, row.cmd, rows.slice(0, index));
  return row.receipt;
}

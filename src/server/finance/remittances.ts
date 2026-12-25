import { isDeepStrictEqual as same } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import { remittanceAgreement } from "../../lib/finance/outflow-protocol";
import { coverage } from "../../lib/finance/coverage";
import { digestOutflow } from "../../lib/finance/digest";
import type { OutflowCommand } from "../../lib/finance/types";
import { decisionSeal } from "../delivery/decision-transaction";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { readBalances, type LedgerState } from "./balances";
import { requireBoundGrant } from "./grants";
import type { OutflowScope } from "./outflow-access";
import { signedOutflows } from "./outflow-history";
import { appendOutflow } from "./outflow-journal";
import { fail } from "./receipts";
import { registerSource } from "./refund-journal";

type Payable = Extract<OutflowCommand, { action: "propose-payable" | "approve-payable" }>;
type Settlement = Extract<OutflowCommand, { action: "propose-settlement" | "approve-settlement" }>;
export type RemittanceCommand = Settlement | Extract<OutflowCommand, { action: "cancel-outflow" }>;

// Authority comes from a separately attested mandate, never from a payment note.
// readBalances locks the original allocations and replays refunds and remittances together.
async function collection(ctx: DeliveryContext, cmd: Payable) {
  const { basis: b, caseID, beneficiaryRef, contractVersion, amountMinor, currency, dueAt } = cmd;
  if (b.kind !== "remittance" || !("agreement" in b)) return fail(409);
  const { paymentKey, allocationKey, allocationRevision } = b;
  const agreement = remittanceAgreement(b.agreement);
  const { agreementRef, providerID, destinationRef, validFrom, validUntil } = agreement;
  if (
    cmd.basisDigest !==
    decisionSeal(ctx.p, "remittance-agreement-v1", [
      caseID,
      cmd.termsDigest,
      paymentKey,
      allocationKey,
      allocationRevision,
      agreementRef,
      providerID,
      destinationRef,
      validFrom,
      validUntil,
      beneficiaryRef,
      contractVersion,
      currency,
      amountMinor,
      dueAt,
    ])
  )
    return fail(409);
  const state = await readBalances(ctx, caseID);
  if (state.status !== "known") return fail(503);
  const { source } = state;
  const { rows } = await ctx.query(
    sql`SELECT * FROM finance_payer_proofs WHERE payment_key=${paymentKey}`,
  );
  const proof = rows[0];
  const payment = state.payments.find((p) => p.rootID === proof?.root_id);
  if (
    !payment ||
    payment.id !== proof.payment_id ||
    payment.payerRef !== proof.payer_ref ||
    payment.evidenceEventID !== proof.evidence_event ||
    payment.currency !== currency ||
    payment.payee.kind !== "company"
  )
    return fail(409);
  const d = payment.details.get(allocationKey) ?? fail(409);
  const line = state.installments.find((i) => i.installmentID === d.installmentID);
  // An unrelated amendment may advance the overall plan. Pin the signed
  // collection line across every version and never revive a closed installment.
  const index = source.versions.findIndex(
    (v) => v.version === cmd.termsVersion && v.digest === cmd.termsDigest,
  );
  const original = source.versions[index]?.plan.lines.find((l) => l.lineId === line?.lineId);
  if (
    !line ||
    line.purpose !== "collection" ||
    line.beneficiary?.id !== providerID ||
    line.payee.kind !== "company" ||
    line.blocked ||
    line.pendingReview ||
    source.closed.has(line.installmentID) ||
    source.cancelled ||
    !original ||
    source.versions.slice(index + 1).some(
      (v) =>
        !same(
          original,
          v.plan.lines.find((l) => l.lineId === original.lineId),
        ),
    ) ||
    source.now < validFrom ||
    source.now >= validUntil ||
    dueAt >= validUntil ||
    d.revision !== allocationRevision ||
    payment.pending ||
    payment.reconciliationHold ||
    BigInt(amountMinor) > d.amount ||
    BigInt(amountMinor) > line.amount
  )
    return fail(409);
  const blocks = await ctx.query(
    sql`SELECT 1 FROM finance_adjustment_blocks WHERE root_id=${payment.rootID} LIMIT 1`,
  );
  if (blocks.rows.length) return fail(409);
  const { S, J } = d.outflow;
  const principal = coverage(0n, [{ A: d.amount - d.moved, ...d.outflow }]).free;
  const remaining = BigInt(amountMinor) - S - J;
  const free = [line.free, principal, remaining].reduce((a, b) => (a < b ? a : b));
  return {
    rootID: payment.rootID,
    transferred: !!d.transferred,
    entry: { kind: "installment" as const, paymentKey, allocationKey, currency },
    agreementRef,
    destinationRef,
    allocationRevision,
    free,
    now: source.now,
    validUntil,
  };
}

export async function remittancePayable(ctx: DeliveryContext, scope: OutflowScope, cmd: Payable) {
  if (scope.payee.kind !== "company") return fail(403);
  const { caseID, contractVersion, currency, beneficiaryRef, dueAt, amountMinor } = cmd;
  const seal = (rootID: number) =>
    decisionSeal(ctx.p, "remittance-payable-v1", [digestOutflow(cmd), rootID]);
  if (cmd.action === "approve-payable") {
    const prior = (await signedOutflows(ctx, caseID)).findLast((r) => r.objectID === cmd.objectID);
    if (
      !prior ||
      prior.cmd.action !== "propose-payable" ||
      prior.input !== cmd.proposalDigest ||
      prior.cmd.basisDigest !== cmd.basisDigest ||
      prior.cmd.currency !== currency ||
      prior.cmd.amountMinor !== amountMinor ||
      prior.cmd.dueAt !== dueAt ||
      prior.cmd.contractVersion !== contractVersion ||
      !same(prior.cmd.basis, cmd.basis)
    )
      return fail(409);
    await requireBoundGrant(
      ctx,
      prior.cmd.expectedActorID,
      { ...scope, capability: "propose-payable" },
      scope.actorID,
    );
    const source = await collection(ctx, prior.cmd);
    return appendOutflow(
      ctx,
      scope,
      cmd,
      prior,
      seal(source.rootID),
      {},
      async () => {},
      source.validUntil,
    );
  }
  const source = await collection(ctx, cmd);
  const key = source.entry.allocationKey;
  const existing = await ctx.query(sql`SELECT 1 FROM finance_payables WHERE collection_key=${key}`);
  if (existing.rows.length) return fail(409);
  return appendOutflow(
    ctx,
    scope,
    cmd,
    undefined,
    seal(source.rootID),
    {},
    async (event) => {
      await registerSource(ctx, event, caseID, source);
      await ctx.query(sql`INSERT INTO finance_payables(event_id,case_id,source_key,beneficiary,contract_version,kind,collection_key,due_at,currency,amount_minor)
 VALUES(${event},${caseID},${source.agreementRef},${beneficiaryRef},${contractVersion},'remittance',${key},${dueAt}::timestamptz,${currency},${amountMinor})`);
    },
    source.validUntil,
  );
}

// This batch admits a single collection allocation. The settlement writer must
// use the same transaction for every entry when multi-entry settlement is added.
export async function remittanceSource(ctx: DeliveryContext, cmd: Settlement) {
  if (cmd.entries.length !== 1) return fail(409);
  const entry = cmd.entries[0];
  const result =
    await ctx.query(sql`SELECT event_id FROM finance_payables WHERE payable_id=${entry.payableID}
 AND case_id=${cmd.caseID} AND kind='remittance'`);
  const history = await signedOutflows(ctx, cmd.caseID);
  const proposal = history.find((r) => r.event === result.rows[0]?.event_id);
  const approval = history.findLast((r) => r.objectID === proposal?.objectID);
  if (
    !proposal ||
    proposal.cmd.action !== "propose-payable" ||
    !approval ||
    approval.cmd.action !== "approve-payable" ||
    approval.cmd.proposalDigest !== proposal.input ||
    approval.receipt.revision !== entry.payableRevision ||
    approval.cmd.beneficiaryRef !== cmd.beneficiaryRef ||
    approval.cmd.currency !== entry.currency
  )
    return fail(409);
  const source = await collection(ctx, proposal.cmd);
  if (
    source.destinationRef !== cmd.destinationRef ||
    source.allocationRevision !== entry.allocationRevision ||
    source.now < approval.cmd.dueAt ||
    source.now >= cmd.expiresAt
  )
    return fail(409);
  return {
    ...source,
    deadline: source.validUntil < cmd.expiresAt ? source.validUntil : cmd.expiresAt,
  };
}

// The approval event itself is J. Never create a second hold outside the journal.
export async function reserveRemittance(
  ctx: DeliveryContext,
  scope: OutflowScope,
  cmd: RemittanceCommand,
) {
  if (scope.payee.kind !== "company" || ctx.readOnly) return fail(403);
  const { caseID } = cmd;
  const prior =
    cmd.objectID === null
      ? undefined
      : (await signedOutflows(ctx, caseID)).findLast((r) => r.objectID === cmd.objectID);
  const fact = decisionSeal(ctx.p, "remittance-reservation-v1", [digestOutflow(cmd)]);
  if (cmd.action === "cancel-outflow") {
    if (
      prior?.cmd.action !== "approve-settlement" ||
      prior.event !== cmd.hold.approvalID ||
      cmd.hold.kind !== "settlement" ||
      cmd.hold.holdKey !== prior.cmd.operationKey ||
      cmd.hold.holdRevision !== 1
    )
      return fail(409);
    return appendOutflow(ctx, scope, cmd, prior, fact, {}, async () => {});
  }
  const source = await remittanceSource(ctx, cmd);
  const { currency, amountMinor, payableID, allocationRevision } = cmd.entries[0];
  if (BigInt(amountMinor) > source.free) return fail(409);
  if (cmd.action === "approve-settlement") {
    if (
      prior?.cmd.action !== "propose-settlement" ||
      prior.input !== cmd.proposalDigest ||
      prior.cmd.destinationRef !== cmd.destinationRef ||
      prior.cmd.expiresAt !== cmd.expiresAt ||
      !same(prior.cmd.entries, cmd.entries)
    )
      return fail(409);
    await requireBoundGrant(
      ctx,
      prior.cmd.expectedActorID,
      { ...scope, capability: "propose-settlement" },
      scope.actorID,
    );
  }
  return appendOutflow(
    ctx,
    scope,
    cmd,
    prior,
    fact,
    {},
    async (event) => {
      await ctx.query(sql`INSERT INTO finance_settlements(event_id,case_id,beneficiary,destination_ref,currency,amount_minor)
 VALUES(${event},${caseID},${cmd.beneficiaryRef},${cmd.destinationRef},${currency},${amountMinor})`);
      await ctx.query(sql`INSERT INTO finance_settlement_allocations(event_id,case_id,beneficiary,currency,amount_minor,payable_id,allocation_revision)
 VALUES(${event},${caseID},${cmd.beneficiaryRef},${currency},${amountMinor},${payableID},${allocationRevision})`);
    },
    source.deadline,
  );
}

export async function remittanceChain(
  ctx: DeliveryContext,
  scope: OutflowScope,
  cmd: Extract<OutflowCommand, { attemptKey: string }>,
) {
  const rows = (await signedOutflows(ctx, cmd.caseID)).filter((r) => r.objectID === cmd.objectID);
  const approval = rows.find((r) => r.event === cmd.hold.approvalID);
  if (
    !approval ||
    approval.cmd.action !== "approve-settlement" ||
    cmd.hold.holdKey !== approval.cmd.operationKey ||
    cmd.hold.holdRevision !== 1 ||
    approval.cmd.entries.length !== 1
  )
    return fail(409);
  const latest = rows.at(-1) ?? fail(409);
  const steps = rows.filter((r) => r.event > approval.event);
  if (cmd.action === "start-outflow") {
    if (steps.length) return fail(409);
    await requireBoundGrant(
      ctx,
      approval.cmd.expectedActorID,
      { ...scope, capability: "approve-settlement" },
      scope.actorID,
    );
    // J has already consumed capacity. Recheck the live mandate, not a second debit.
    const { deadline } = await remittanceSource(ctx, approval.cmd);
    return { latest, steps, source: undefined, deadline };
  }
  return { latest, steps, source: undefined };
}

// Only a verified allocation to the institution in the signed direct-payment
// line explains an external receipt. Other observations need human review.
export function directReceiptReview(state: LedgerState, allocationKey: string, recipient: unknown) {
  for (const payment of state.payments) {
    const detail = payment.details.get(allocationKey);
    if (!detail) continue;
    const line = state.installments.find((i) => i.installmentID === detail.installmentID);
    if (
      line?.purpose === "direct" &&
      line.payee.kind === "provider" &&
      same(line.payee, recipient) &&
      same(payment.payee, line.payee) &&
      !payment.pending &&
      !payment.reconciliationHold &&
      detail.amount > detail.moved
    )
      return "external";
  }
  return "manual-review";
}

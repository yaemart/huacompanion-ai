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
export async function collection(
  ctx: DeliveryContext,
  cmd: Payable,
  purpose: "spend" | "view" = "spend",
) {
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
    sql`SELECT p.*,r.channel,r.merchant_account_id FROM finance_payer_proofs p JOIN finance_payment_roots r ON r.id=p.root_id WHERE p.payment_key=${paymentKey}`,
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
    !original ||
    dueAt >= validUntil ||
    typeof proof.channel !== "string" ||
    typeof proof.merchant_account_id !== "number"
  )
    return fail(409);
  const blocked =
    line.blocked ||
    line.pendingReview ||
    source.closed.has(line.installmentID) ||
    source.cancelled ||
    source.versions.slice(index + 1).some(
      (v) =>
        !same(
          original,
          v.plan.lines.find((l) => l.lineId === original.lineId),
        ),
    ) ||
    source.now < validFrom ||
    source.now >= validUntil ||
    d.revision !== allocationRevision ||
    payment.pending ||
    payment.reconciliationHold ||
    BigInt(amountMinor) > d.amount ||
    BigInt(amountMinor) > line.amount;
  const blocks = await ctx.query(
    sql`SELECT 1 FROM finance_adjustment_blocks WHERE root_id=${payment.rootID} LIMIT 1`,
  );
  const unavailable = blocked || blocks.rows.length > 0;
  if (unavailable && purpose === "spend") return fail(409);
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
    free: unavailable ? 0n : free,
    account: { channel: proof.channel, merchantAccountID: proof.merchant_account_id },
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

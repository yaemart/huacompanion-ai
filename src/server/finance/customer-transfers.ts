import { sql } from "@payloadcms/db-postgres";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { LedgerState } from "./balances";
import { available, move } from "./transfer-balance";
import { movementEvent } from "./transfer-events";
import { digestCommand } from "../../lib/finance/digest";
import { CrmError } from "../../lib/crm";
import { fail } from "./receipts";

export async function customerTransfers(
  ctx: DeliveryContext,
  state: LedgerState,
  payerCustomerID: number,
) {
  const { source, payments, installments } = state;
  const { caseID, effectiveFingerprint } = source.plan;
  const base = {
    payerCustomerID,
    termsVersion: source.version,
    termsDigest: source.digest,
    effectiveFingerprint,
  };
  const open = (
    await ctx.query(sql`SELECT event_id FROM finance_transfer_events t JOIN finance_events e ON e.id=t.event_id
 WHERE t.case_id=${caseID} AND e.customer_id=${payerCustomerID} AND t.consent_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM finance_transfer_events r WHERE r.consent_id=t.event_id) ORDER BY event_id`)
  ).rows;
  const revocations = [];
  for (const row of open) {
    const objectID = Number(row.event_id);
    const { cmd } = await movementEvent(ctx, objectID);
    if (
      cmd.action !== "authorize-transfer" ||
      cmd.payerCustomerID !== payerCustomerID ||
      cmd.caseID !== caseID
    )
      return fail(503);
    revocations.push({
      objectID,
      consentDigest: digestCommand(cmd),
      expiresAt: cmd.expiresAt,
      termsVersion: cmd.termsVersion,
      entries: cmd.entries.map(({ allocationKey, installmentID, currency, amountMinor }) => ({
        allocationKey,
        installmentID,
        currency,
        amountMinor,
      })),
    });
  }
  const choices = [];
  for (const payment of payments) {
    const proof = (
      await ctx.query(sql`SELECT payment_key FROM finance_payer_proofs
WHERE payment_id=${payment.id} AND customer_id=${payerCustomerID}`)
    ).rows[0];
    if (!proof) continue;
    for (const [allocationKey, detail] of payment.details) {
      const old = installments.find((i) => i.installmentID === detail.installmentID);
      if (!old) continue;
      const origin = source.closed
        .get(old.installmentID)
        ?.sources.find((i) => i.paymentID === payment.id && i.rootID === payment.rootID);
      if (!origin) continue;
      const remainder =
        BigInt(origin.assigned) -
        BigInt(origin.retained) -
        (payment.moved.get(old.installmentID) ?? 0n);
      const free = available(payment, allocationKey, origin.revision, BigInt(origin.retained));
      for (const target of installments) {
        if (source.replacements.get(old.lineId) !== target.lineId) continue;
        if (
          installments.some(
            (i) => (i.lineId === old.lineId || i.lineId === target.lineId) && i.H > 0n,
          )
        )
          continue;
        const max = [free, remainder, target.topUp, 1000000000n].reduce((a, b) => (a < b ? a : b));
        if (max <= 0n) continue;
        const {
          sourceVersion,
          lineId,
          lineRevision,
          installmentID,
          installmentRevision,
          purpose,
          payee,
          beneficiary,
          currency,
        } = target;
        const entry = {
          paymentKey: String(proof.payment_key),
          allocationKey,
          allocationRevision: detail.revision,
          balanceRevision: payment.revision,
          sourceVersion,
          lineId,
          lineRevision,
          installmentID,
          installmentRevision,
          purpose,
          payee,
          beneficiary,
          currency,
          amountMinor: Number(max),
        };
        const choice = { ...base, entries: [entry] };
        try {
          // Apply exactly the write-side eligibility checks on a disposable projection.
          await move(ctx, structuredClone(state), {
            ...choice,
            caseID,
            expectedCaseRevision: source.caseRevision,
            action: "authorize-transfer",
            expectedCustomerID: payerCustomerID,
            agree: true,
            protocol: "finance-v1",
            operationKey: crypto.randomUUID(),
            objectID: null,
            expectedRevision: 0,
            expiresAt: source.now,
          });
          choices.push({ from: old.installmentID, choice });
        } catch (e) {
          if (!(e instanceof CrmError && [403, 409].includes(e.status))) throw e;
        }
      }
    }
  }
  return { choices, revocations };
}

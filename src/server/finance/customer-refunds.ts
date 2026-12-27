import { sql } from "@payloadcms/db-postgres";
import { digest, integer, literal, record, shape, text, uuid } from "../../lib/quote-v3-fields";
import { parseOutflow } from "../../lib/finance/outflow-protocol";
import { decisionSeal } from "../delivery/decision-transaction";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { latest } from "../delivery/resources";
import type { LedgerState } from "./balances";
import { signedOutflows } from "./outflow-history";
import { fail } from "./receipts";
import { refundBasis, refundSourceLimit } from "./refund-basis";
import { customerRefunds } from "./refund-plan";

const envelope = {
  protocol: literal("customer-refund-v1"),
  operationKey: uuid,
  caseID: integer(2147483647),
  expectedCustomerID: integer(2147483647),
  expectedCaseRevision: integer(),
  token: digest,
};
export function refundIntent(raw: unknown) {
  try {
    if (record(raw).action === "request-refund")
      return shape({
        ...envelope,
        action: literal("request-refund"),
        amountMinor: integer(1000000000),
        reason: text(2000),
      })(raw);
    return shape({
      ...envelope,
      action: literal("agree-refund"),
      agree: (v) => (v === true ? true : fail(400)),
    })(raw);
  } catch {
    return fail(400);
  }
}

type Rights = { sessionBinding: string; request?: number; agree?: number; viewID?: number };
type Option = {
  paymentLabel: string;
  lineId: string | null;
  installmentID: string | null;
  currency: string;
  limitMinor: string;
  token: string;
};

// Stable across tabs, including two sessions of the same payer. The transaction
// enforces a single aftercare key for the same source snapshot.
function opaqueID(ctx: DeliveryContext, domain: string, values: unknown[]) {
  const h = decisionSeal(ctx.p, domain, values);
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    "8" + h.slice(13, 16),
    "a" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
}

export async function refundChoices(
  ctx: DeliveryContext,
  state: LedgerState,
  customerID: number,
  rights: Rights,
) {
  const { source } = state;
  const caseID = source.plan.caseID;
  const common = {
    protocol: "finance-outflow-v1",
    caseID,
    expectedCustomerID: customerID,
    expectedCaseRevision: source.caseRevision,
    termsVersion: source.version,
    termsDigest: source.digest,
    effectiveFingerprint: source.plan.effectiveFingerprint,
  };
  const rows = await signedOutflows(ctx, caseID);
  const prior = await customerRefunds(ctx, caseID, customerID, rows);
  const requests = new Map<string, (key: string, amount: number, reason: string) => object>();
  const agreements = new Map<string, (key: string) => object>();
  const refundSources: Option[] = [];
  // These fields can be reconstructed from a signed command after its choice
  // disappears. Bind only the grants relevant to this operation.
  function seal(revision: number, action: "request-refund" | "agree-refund", key: unknown) {
    return decisionSeal(ctx.p, "customer-refund-choice-v1", [
      caseID,
      customerID,
      revision,
      rights.sessionBinding,
      rights.viewID,
      action,
      action === "request-refund" ? rights.request : rights.agree,
      key,
    ]);
  }
  const refunds = prior.map((r) => {
    const destinations = r.destinations.map((d) => ({
      ...d,
      verifiedMinor: d.status === "verified" ? d.amountMinor : 0,
      reversedMinor: d.status === "reversed" ? d.amountMinor : 0,
    }));
    let agreement: string | undefined;
    if (rights.agree && r.status === "proposed") {
      const row = rows.findLast((x) => x.objectID === r.objectID);
      if (
        !row ||
        row.cmd.action !== "propose-refund" ||
        row.receipt.revision !== r.revision ||
        !r.planDigest
      )
        return fail(503);
      const {
        aftercareKey,
        aftercareRevision,
        basisDigest,
        refundTermsVersion,
        entries,
        planVersion,
        expiresAt,
      } = row.cmd;
      agreement = seal(source.caseRevision, "agree-refund", [r.objectID, r.planDigest, r.revision]);
      agreements.set(agreement, (operationKey) => ({
        ...common,
        action: "agree-refund",
        operationKey,
        agree: true,
        objectID: r.objectID,
        expectedRevision: r.revision,
        aftercareKey,
        aftercareRevision,
        basisDigest,
        refundTermsVersion,
        entries,
        planVersion,
        expiresAt,
        planDigest: r.planDigest,
      }));
    }
    return { ...r, destinations, ...(agreement && { agreement }) };
  });

  if (rights.request)
    for (const payment of state.payments) {
      if (payment.pending || payment.reconciliationHold) continue;
      const proof =
        await ctx.query(sql`SELECT payment_key FROM finance_payer_proofs WHERE customer_id=${customerID}
AND root_id=${payment.rootID} AND payment_id=${payment.id} AND payer_ref=${payment.payerRef} AND evidence_event=${payment.evidenceEventID}`);
      const paymentKey = proof.rows[0]?.payment_key;
      if (typeof paymentKey !== "string") continue;
      const paymentLabel = decisionSeal(ctx.p, "refund-public-source-v1", [
        caseID,
        customerID,
        paymentKey,
      ]).slice(0, 12);
      const destinationRef = opaqueID(ctx, "customer-refund-original-v1", [
        caseID,
        customerID,
        paymentKey,
      ]);
      const { currency, revision: balanceRevision } = payment;
      function option(
        limit: bigint,
        refundTermsVersion: number,
        lineId: string | null,
        installmentID: string | null,
        key: string | null,
        detail: object,
      ) {
        if (limit <= 0n) return;
        // Check the current plan for this precise allocation. A sibling in a
        // different state must neither reopen an unknown transfer nor hide a released one.
        let previous: number | null = null;
        for (const plan of prior) {
          const last = rows.findLast((r) => r.objectID === plan.objectID && !!r.refundRecord);
          if (!last || !("aftercareKey" in last.cmd)) return fail(503);
          const index = last.cmd.entries.findIndex(
            (e) =>
              e.paymentKey === paymentKey &&
              (key === null ? e.kind === "overpayment" : e.allocationKey === key),
          );
          if (index < 0) continue;
          const part = plan.destinations[index] ?? fail(503);
          if (
            [
              "requested",
              "proposed",
              "agreed",
              "pending",
              "approved",
              "processing",
              "unknown",
              "recorded",
            ].includes(part.status)
          )
            return;
          previous = Math.max(previous ?? 0, last.event);
        }
        const aftercareKey = opaqueID(ctx, "customer-refund-request-v1", [
          caseID,
          customerID,
          paymentKey,
          key,
          balanceRevision,
          previous,
          source.version,
          source.digest,
          detail,
          String(limit),
        ]);
        const token = seal(source.caseRevision, "request-refund", aftercareKey);
        refundSources.push({
          paymentLabel,
          lineId,
          installmentID,
          currency,
          limitMinor: String(limit),
          token,
        });
        requests.set(token, (operationKey, amountMinor, reason) => {
          if (BigInt(amountMinor) > limit) return fail(409);
          return {
            ...common,
            operationKey,
            action: "request-refund",
            objectID: null,
            expectedRevision: 0,
            reason,
            aftercareKey,
            aftercareRevision: 1,
            basisDigest: source.digest,
            refundTermsVersion,
            entries: [
              { paymentKey, balanceRevision, currency, destinationRef, amountMinor, ...detail },
            ],
          };
        });
      }
      if (payment.unallocated > 0n) {
        // A root has one surplus source even if the initial registration
        // came from another entry point. Revisions only guard its balance.
        const registered = await ctx.query(sql`SELECT source_key FROM finance_outflow_sources
          WHERE root_id=${payment.rootID} AND case_id=${caseID} AND surplus`);
        const existing = registered.rows[0]?.source_key;
        option(payment.unallocated, source.version, null, null, null, {
          kind: "overpayment",
          allocationKey:
            existing ?? opaqueID(ctx, "customer-refund-surplus-v1", [caseID, payment.rootID]),
          allocationRevision: balanceRevision,
        });
      }
      for (const [allocationKey, d] of payment.details) {
        const inst =
          state.installments.find((i) => i.installmentID === d.installmentID) ?? fail(503);
        const { lineId, lineRevision, installmentID, installmentRevision, sourceVersion } = inst;
        const line = source.versions.flatMap((v) => v.plan.lines).find((l) => l.lineId === lineId);
        if (!line) continue;
        const item = source.items.get(lineId) ?? source.closed.get(installmentID)?.itemID;
        const itemRevision = item ? ((await latest(ctx, item))?.revision ?? 1) : null;
        option(
          refundSourceLimit(state, payment, allocationKey, true),
          line.refundTermsVersion,
          lineId,
          installmentID,
          allocationKey,
          {
            kind: "installment",
            allocationKey,
            allocationRevision: d.revision,
            lineId,
            lineRevision,
            installmentID,
            installmentRevision,
            sourceVersion,
            itemKey: item ? lineId : null,
            itemRevision,
          },
        );
      }
    }
  async function command(input: ReturnType<typeof refundIntent>) {
    // Replay an identical intent through the ordinary receipt authorization
    // path. Never generate a new command from a consumed option.
    const stored = rows.find(
      ({ cmd }) =>
        "expectedCustomerID" in cmd &&
        cmd.expectedCustomerID === customerID &&
        cmd.operationKey === input.operationKey,
    )?.cmd;
    if (stored) {
      if (input.expectedCaseRevision !== stored.expectedCaseRevision) return fail(409);
      if (
        input.action === "request-refund" &&
        stored.action === "request-refund" &&
        stored.entries.length === 1 &&
        input.amountMinor === stored.entries[0].amountMinor &&
        input.reason === stored.reason &&
        input.token === seal(stored.expectedCaseRevision, stored.action, stored.aftercareKey)
      )
        return stored;
      if (
        input.action === "agree-refund" &&
        stored.action === "agree-refund" &&
        input.token ===
          seal(stored.expectedCaseRevision, stored.action, [
            stored.objectID,
            stored.planDigest,
            stored.expectedRevision,
          ])
      )
        return stored;
      return fail(409);
    }
    if (input.expectedCaseRevision !== source.caseRevision) return fail(409);
    const data =
      input.action === "request-refund"
        ? requests.get(input.token)?.(input.operationKey, input.amountMinor, input.reason)
        : agreements.get(input.token)?.(input.operationKey);
    if (!data) return fail(409);
    const cmd = parseOutflow(data);
    if (cmd.action === "request-refund") cmd.basisDigest = (await refundBasis(ctx, cmd)).digest;
    return cmd;
  }
  return { publicView: { refunds, ...(rights.request && { refundSources }) }, command };
}

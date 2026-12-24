import { choice, digest, nullable, shape, text, uuid } from "../../lib/quote-v3-fields";
import { priceMinor } from "../../lib/finance/money";
import { refundLimit } from "../../lib/finance/settlement-math";
import { digestOutflow } from "../../lib/finance/digest";
import { decisionSeal } from "../delivery/decision-transaction";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { OutflowScope } from "./outflow-access";
import type { OutflowCommand } from "../../lib/finance/types";
import type { RefundBasis } from "./refund-basis";
import { fail } from "./receipts";

const fee = shape({
  origin: uuid,
  retainedMinor: priceMinor,
  refundableFeeMinor: priceMinor,
  nonRefundableFeeMinor: priceMinor,
  evidenceRef: uuid,
});
const assessment = shape({
  reason: choice([
    "cancellation",
    "partial",
    "late",
    "reschedule",
    "provider-exit",
    "overpayment",
  ] as const),
  communication: text(2000),
  pending: nullable(text(2000)),
  items: (raw: unknown) => {
    if (!Array.isArray(raw) || !raw.length || Object.keys(raw).length !== raw.length)
      return fail(400);
    return Array.from(raw, fee);
  },
});
const proof = shape({ assessment, signature: digest });
export type Assessment = ReturnType<typeof proof>;

// Server-side attestation covers the exact sources, original destinations, assessment and proposal.
// No browser command can issue it. The isolated fixture supplies fictional evidence only.
export function readAssessment(ctx: DeliveryContext, cmd: OutflowCommand, raw: unknown) {
  if (cmd.action !== "propose-refund") {
    if (raw !== undefined) return fail(400);
    return null;
  }
  let evidence: Assessment;
  try {
    evidence = proof(raw);
  } catch {
    return fail(400);
  }
  if (
    evidence.signature !==
    decisionSeal(ctx.p, "refund-assessment-v1", [digestOutflow(cmd), evidence.assessment])
  )
    return fail(403);
  return evidence;
}

export function disclosedLines(basis: RefundBasis, scope: OutflowScope, review: Assessment | null) {
  const items = review?.assessment.items ?? [];
  if (
    review &&
    (items.length !== basis.lines.length ||
      new Set(items.map((f) => f.evidenceRef)).size !== items.length)
  )
    return fail(409);
  return basis.lines.map((line) => {
    const fee = items.find((f) => f.origin === line.origin);
    if (review && !fee) return fail(409);
    const bucket = { payee: scope.payee, currency: basis.sources[0].entry.currency };
    const parts = line.parts.map((p) => ({
      ...bucket,
      sourceDetailID: p.sourceDetailID,
      A: BigInt(p.A),
      H: BigInt(p.H),
      R: BigInt(p.R),
      J: BigInt(p.J),
      S: BigInt(p.S),
    }));
    const refunded = parts.reduce((sum, p) => sum + p.R, 0n);
    const held = parts.reduce((sum, p) => sum + p.H, 0n);
    const principal = parts.reduce((sum, p) => sum + p.A, 0n);
    let limitMinor: string | null = null;
    if (fee) {
      const retained = BigInt(fee.retainedMinor);
      if (
        retained < BigInt(line.retainedFloor) ||
        (line.surplus &&
          (fee.retainedMinor || fee.nonRefundableFeeMinor || fee.refundableFeeMinor)) ||
        retained + BigInt(fee.nonRefundableFeeMinor) + BigInt(fee.refundableFeeMinor) > principal
      )
        return fail(409);
      const charges = fee.nonRefundableFeeMinor
        ? [{ ...bucket, sourceID: fee.evidenceRef, amount: BigInt(fee.nonRefundableFeeMinor) }]
        : [];
      try {
        limitMinor = String(
          refundLimit(
            { ...bucket, principal, refunded, held, retained, nonRefundableFees: charges },
            parts,
          ),
        );
      } catch {
        return fail(409);
      }
      if (line.originalMinor !== undefined) {
        const ceiling =
          BigInt(line.originalMinor) -
          retained -
          BigInt(fee.nonRefundableFeeMinor) -
          refunded -
          held;
        if (ceiling < BigInt(limitMinor)) limitMinor = String(ceiling);
      }
      if (BigInt(line.requestedMinor) > BigInt(limitMinor)) return fail(409);
    }
    return {
      lineId: line.surplus ? null : line.origin,
      unit: line.unit,
      done: line.done,
      remaining: line.remaining,
      disputed: line.disputed,
      publicNote: line.publicNote,
      requestedMinor: line.requestedMinor,
      retainedMinor: fee?.retainedMinor ?? null,
      refundableFeeMinor: fee?.refundableFeeMinor ?? null,
      nonRefundableFeeMinor: fee?.nonRefundableFeeMinor ?? null,
      refundedMinor: String(refunded),
      heldMinor: String(held),
      limitMinor,
    };
  });
}

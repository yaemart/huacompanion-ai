import { balance, money } from "./money.ts";
import type { commissionAgreement } from "./outflow-protocol.ts";

export type ApprovedBasis = Pick<
  ReturnType<typeof commissionAgreement>,
  "calculation" | "rounding" | "clawback"
> & {
  grossMinor: bigint;
  refundMinor: bigint;
};

// Round the cumulative entitlement once, never the individual refund.
export function commissionDelta(basis: ApprovedBasis, booked: bigint): bigint {
  const { grossMinor: gross, refundMinor: refund, calculation: rule, rounding, clawback } = basis;
  if (
    !balance(gross) ||
    balance(refund) > gross ||
    !["floor", "half-up"].includes(rounding) ||
    !["recalculate", "full-refund-only"].includes(clawback)
  )
    throw Error("Invalid commission basis");
  const net = clawback === "full-refund-only" && refund < gross ? gross : gross - refund;
  const fixed = rule.kind === "fixed";
  if (!fixed && (rule.kind !== "percentage" || rule.basisPoints > 10000))
    throw Error("Invalid commission rate");
  const numerator = net * money(fixed ? rule.amountMinor : rule.basisPoints);
  const denominator = fixed ? gross : 10000n;
  const rounded = (numerator + (rounding === "half-up" ? denominator / 2n : 0n)) / denominator;
  return balance(rounded) - balance(booked);
}

export function commissionPosition(accrued: bigint, paid: bigint) {
  const due = balance(accrued) - balance(paid);
  return { payable: due > 0n ? due : 0n, recoverable: due < 0n ? -due : 0n };
}

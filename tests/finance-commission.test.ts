import assert from "node:assert/strict";
import test from "node:test";
import {
  commissionDelta,
  commissionPosition,
  type ApprovedBasis,
} from "../src/lib/finance/commission.ts";

const basis: ApprovedBasis = {
  grossMinor: 80000n,
  refundMinor: 5000n,
  calculation: { kind: "percentage", basisPoints: 1000 },
  rounding: "half-up",
  clawback: "recalculate",
};

test("partner commission rounds the cumulative amount and preserves residuals", () => {
  assert.equal(commissionDelta(basis, 8000n), -500n);
  assert.equal(commissionDelta({ ...basis, refundMinor: 5005n }, 7500n), 0n);
  assert.equal(commissionDelta({ ...basis, refundMinor: 5006n }, 7500n), -1n);
  assert.equal(commissionDelta({ ...basis, refundMinor: 5005n, rounding: "floor" }, 7500n), -1n);
  assert.equal(commissionDelta({ ...basis, refundMinor: 5006n }, 7499n), 0n);
});

test("fixed amounts follow only the approved clawback terms", () => {
  const fixed = { ...basis, calculation: { kind: "fixed" as const, amountMinor: 1111 } };
  assert.equal(commissionDelta(fixed, 1111n), -69n);
  const full = { ...fixed, clawback: "full-refund-only" as const };
  assert.equal(commissionDelta(full, 1111n), 0n);
  assert.equal(commissionDelta({ ...full, refundMinor: 80000n }, 1111n), -1111n);
  assert.equal(commissionDelta({ ...full, refundMinor: 79999n }, 0n), 1111n);
});

test("overpaid partner stays recoverable without consuming another partner's payable", () => {
  assert.deepEqual(commissionPosition(7500n, 8000n), { payable: 0n, recoverable: 500n });
  assert.deepEqual(commissionPosition(0n, 8000n), { payable: 0n, recoverable: 8000n });
  assert.deepEqual(commissionPosition(7500n, 500n), { payable: 7000n, recoverable: 0n });
  assert.throws(() => commissionPosition(1n, -1n));
});

test("unapproved amounts and malformed rules never become a zero accrual", () => {
  for (const patch of [
    { grossMinor: 0n },
    { refundMinor: 80001n },
    { rounding: null },
    { clawback: null },
    { calculation: { kind: "percentage", basisPoints: 10001 } },
    { calculation: { kind: "fixed", amountMinor: 0 } },
  ]) {
    assert.throws(() => commissionDelta({ ...basis, ...patch } as ApprovedBasis, 0n));
  }
});

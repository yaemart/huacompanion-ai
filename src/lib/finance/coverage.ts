import { balance } from "./money.ts";

export type Part = {
  A: bigint; // gross allocation, including refunded principal
  R: bigint; // verified refunds
  H: bigint; // outstanding refund holds, counted once
  S: bigint; // net remitted
  J: bigint; // outstanding remittance holds
  // Disjoint portions of the remaining free balance locked against transfer.
  retained?: bigint;
  disputed?: bigint;
};

export type Coverage = {
  gap: bigint;
  topUp: bigint;
  free: bigint;
  transferable: bigint;
};

function shortfall(due: bigint, amount: bigint) {
  return due > amount ? due - amount : 0n;
}

// One installment, currency and payee at a time. Never offset an invalid bucket
// against a sibling or use a combined free amount to authorize a source debit.
export function coverage(due: bigint, parts: readonly Part[]): Coverage {
  balance(due);
  if (!Array.isArray(parts)) throw new Error("Invalid finance allocations");
  let received = 0n;
  let covered = 0n;
  let free = 0n;
  let transferable = 0n;
  for (const { A, R, H, S, J, retained = 0n, disputed = 0n } of parts) {
    const paid = balance(A) - balance(R);
    const net = paid - balance(H);
    const available = balance(net - balance(S) - balance(J));
    const movable = balance(available - balance(retained) - balance(disputed));
    received += paid;
    covered += net;
    free += available;
    transferable += movable;
  }
  return { gap: shortfall(due, covered), topUp: shortfall(due, received), free, transferable };
}

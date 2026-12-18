const maximum = 1_000_000_000n;

// A frozen price can be zero. Transactions and individual installments cannot.
export function priceMinor(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    Object.is(value, -0) ||
    value < 0 ||
    value > maximum
  ) {
    throw new Error("Invalid finance price");
  }
  return value;
}

export function money(value: unknown): bigint {
  const amount = BigInt(priceMinor(value));
  if (amount === 0n) throw new Error("Expected positive finance amount");
  return amount;
}

export function balance(value: bigint): bigint {
  if (typeof value !== "bigint" || value < 0n || value > maximum) {
    throw new Error("Invalid finance balance");
  }
  return value;
}

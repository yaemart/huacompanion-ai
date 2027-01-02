import type { quoteCurrencies } from "../business.ts";

export type Currency = (typeof quoteCurrencies)[number];
export type Money = Readonly<{ currency: Currency; amountMinor: bigint }>;

// A source is unique within its accounting entity. The anchor is not part of
// that identity: converting an inquiry must not create another time expense.
export type Source = Readonly<{
  sourceType: string;
  event: number;
  purpose: string;
  version: number;
}>;

export type Anchor =
  | { kind: "inquiry"; inquiryID: number }
  | { kind: "case"; caseID: number }
  | { kind: "segment"; caseID: number; itemKey: string; segmentKey: string }
  | { kind: "channel-period"; channel: string; month: string };

export type Cut = Readonly<{
  asOf: string;
  upperBounds: Readonly<Record<string, number>>;
  rulesDigest: string;
}>;

export type Result<T> = Readonly<{
  value: T | null;
  gaps: readonly string[];
  covered: number;
  total: number;
}>;

// Minor units per actual minute. The caller supplies an approved version;
// there is no implicit currency, rounding policy, price or wall clock.
export type Rate = Readonly<{
  version: number;
  currency: Currency;
  numerator: bigint;
  denominator: bigint;
  rounding: "half-up" | "half-even";
  validFrom: string;
  validUntil: string | null;
}>;

export type CostBasis = Readonly<{
  totalPrice: Money;
  discount: Money;
  fees: readonly Money[];
  actualMinutes: bigint;
  billingUnits: bigint;
}>;

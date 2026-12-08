import type { quoteCurrencies } from "./business.ts";
import type { ProductKey } from "./catalog-pricing-options.ts";
import type { Locale } from "./locales.ts";

export type QuoteV3Currency = (typeof quoteCurrencies)[number];
export type QuoteV3Unit = "per-action" | "per-hour";
export type QuoteV3Fulfillment = "direct" | "supplier" | "professional-coordination";
type PartyBasis = { basisRef: string; duty: string };
export type PartyIntent = PartyBasis &
  (
    | { kind: "company" }
    | { kind: "provider"; id: number }
    | { kind: "staff"; id: number }
    | { kind: "manual"; name: string }
  );
export type PublicParty = { kind: PartyIntent["kind"]; name: string; duty: string };
export type QuoteV3Responsibilities<T> = {
  execution: T;
  undertaking: T;
  contracting: T;
  payee: T;
  aftercare: T;
  huaCommitment: T & { limitations: string };
};
export type QuoteV3Window = {
  city: "shanghai";
  language: Locale;
  startsAt: string;
  endsAt: string;
};
export type QuoteV3Payment<T> = {
  kind: "pay-hua" | "pay-third-party" | "hua-collects-for-third-party";
  thirdPartyFeeNote: string;
  depositNote: string;
  collection: {
    beneficiary: T;
    reason: string;
    customerNote: string;
  } | null;
};
export type QuoteV3Adjustment = { unitMinor: number; reason: string; customerNote: string };
export type QuoteV3TermsSource =
  | { kind: "manual"; note: string }
  | { kind: "template"; templateKey: string; sourceUpdatedAt: string };
export type QuoteV3LineIntent = {
  clientLineKey: string;
  label: string;
  quantity: number;
  productKey: ProductKey;
  actionCode: string;
  unit: QuoteV3Unit;
  priceID: number;
  capabilityID: number;
  serviceWindow: QuoteV3Window;
  fulfillment: QuoteV3Fulfillment;
  responsibility: QuoteV3Responsibilities<PartyIntent> & {
    execution: Extract<PartyIntent, { kind: "staff" | "provider" }>;
    payee: Extract<PartyIntent, { kind: "company" | "provider" }>;
    huaCommitment: Extract<PartyIntent, { kind: "company" }> & { limitations: string };
  };
  paymentArrangement: QuoteV3Payment<Extract<PartyIntent, { kind: "provider" }>>;
  adjustment: QuoteV3Adjustment | null;
  conditionsAcknowledgement: string | null;
  costVersionID?: number | null;
};
export type QuoteV3CommandIdentity = {
  protocol: "quote-v3";
  expectedActorID: number;
  caseID: number;
  expectedCaseRevision: number;
  operationKey: string;
};
export type QuoteV3Quote<T> = {
  title: string;
  scope: string;
  included: string;
  excluded: string;
  terms: string;
  currency: QuoteV3Currency;
  expiresAt: string;
  termsSource: QuoteV3TermsSource;
  lines: T[];
};
export type QuoteV3CreateIntent = QuoteV3CommandIdentity & {
  action: "quote";
  quote: QuoteV3Quote<QuoteV3LineIntent>;
  source?: { baseQuoteID: number; sourceUpdatedAt: string };
};

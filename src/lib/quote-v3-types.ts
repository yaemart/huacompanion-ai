import type { quoteCurrencies } from "./business.ts";
import type { ProductKey } from "./catalog-pricing-options.ts";
import type { Locale } from "./locales.ts";
import type { validateQuoteV3PrivateBundle } from "./quote-v3-protocol.ts";

export type QuoteV3Currency = (typeof quoteCurrencies)[number];
export type QuoteV3Unit = "per-action" | "per-hour";
export type QuoteV3Fulfillment = "direct" | "supplier" | "professional-coordination";
type PartyBasis = { basisRef: string; duty: string };
export const quoteV3RoleKeys = [
  "execution",
  "undertaking",
  "contracting",
  "payee",
  "aftercare",
  "huaCommitment",
] as const;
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
  selection?: { catalog: string; names: string[] };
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
  paymentPlan?: import("./finance/terms.ts").DraftPlan;
  action: "quote";
  quote: QuoteV3Quote<QuoteV3LineIntent>;
  source?: { baseQuoteID: number; sourceUpdatedAt: string };
};

export type QuoteV3Scope = Record<
  "included" | "excluded" | "materialsPolicyRef" | "responseWindow" | "overage" | "deliverables",
  string
>;
export type QuoteV3PriceSnapshot = {
  version: number;
  baseMinor: number;
  unitMinor: number;
  currency: QuoteV3Currency;
  unit: QuoteV3Unit;
  priceMode: "fixed" | "from";
  priceConditions: string | null;
  taxNote: string;
  validFrom: string;
  validUntil: string;
  scopeRevision: string;
  scopeSnapshot: QuoteV3Scope;
};
export type QuoteV3PublicPayment = {
  thirdPartyFeeNote: string;
  depositNote: string;
} & (
  | { kind: "pay-hua" | "pay-third-party"; collection: null }
  | {
      kind: "hua-collects-for-third-party";
      collection: {
        beneficiary: PublicParty & { kind: "provider" };
        customerNote: string;
      };
    }
);
export type QuoteV3FrozenLine = Pick<
  QuoteV3LineIntent,
  | "label"
  | "quantity"
  | "productKey"
  | "actionCode"
  | "unit"
  | "serviceWindow"
  | "fulfillment"
  | "conditionsAcknowledgement"
> & {
  lineId: string;
  unitMinor: number;
  priceSnapshot: QuoteV3PriceSnapshot;
  responsibilitySnapshot: QuoteV3Responsibilities<PublicParty> & {
    execution: PublicParty & { kind: "staff" | "provider" };
    payee: PublicParty & { kind: "company" | "provider" };
    huaCommitment: PublicParty & { kind: "company"; limitations: string };
  };
  paymentArrangement: QuoteV3PublicPayment;
  adjustment: { baseMinor: number; unitMinor: number; customerNote: string } | null;
};
/** Immutable contract only; lifecycle metadata and private rows are validated by their services. */
export type QuoteV3Stored = QuoteV3Quote<QuoteV3FrozenLine> & {
  id: number;
  serviceCase: number;
  revision: number;
  lineFormat: 3;
  contractSchema: 3;
  termsRevision: string;
  totalMinor: number;
  contractFingerprint: string;
};
export type QuoteV3Public = QuoteV3Stored;

export type QuoteV3ReviewSets = Record<
  "responsibility" | "priceAdjustment" | "collection" | "unknownCost",
  string[]
>;
type QuoteV3Target = QuoteV3CommandIdentity & {
  jointDigest?: string;
  quote: number;
  expectedQuoteUpdatedAt: string;
};
export type QuoteV3StaffCommand =
  | QuoteV3CreateIntent
  | (QuoteV3Target &
      (
        | { action: "submit-review" | "send" }
        | { action: "withdraw"; reason: string }
        | {
            action: "review";
            decision: "approved" | "rejected";
            reason: string;
            selfReview: boolean;
            confirmations: QuoteV3ReviewSets;
          }
      ))
  | (QuoteV3CommandIdentity & {
      action: "stage";
      stage: "discovery" | "quoting" | "paused" | "cancelled";
      reason: string;
    });
export const quoteConfirmationSessionHeader = "X-Quote-Confirmation-Session";
export type QuoteV3ConfirmIntent = {
  action: "confirm";
  quote: number;
  key: string;
  expectedCustomerID: number;
  expectedQuoteUpdatedAt: string;
  expectedQuoteFingerprint: string;
} & (
  | { confirmationVersion: 2; confirmationTrack?: "legacy" }
  | {
      confirmationVersion: 3;
      jointDigest: string;
      envelopeDigest: string;
      agree: true;
      confirmationTrack?: never;
    }
);
export type QuoteV3StaffResult = { case: number; eventID: number; duplicate?: true } & (
  { quote: number; quoteRevision: number } | { quote: null; quoteRevision: null }
);
export type QuoteV3PrivateBundle = ReturnType<typeof validateQuoteV3PrivateBundle>;

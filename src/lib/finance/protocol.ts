import { quoteCurrencies } from "../business.ts";
import { catalogInstant as instant } from "../quote-time.ts";
import {
  quoteV3Choice as choice,
  quoteV3Digest as digest,
  quoteV3Integer as integer,
  quoteV3Literal as literal,
  quoteV3Record as record,
  quoteV3Shape as shape,
  quoteV3Text as text,
  quoteV3UUID as uuid,
} from "../quote-v3-contract.ts";
import { balance, money } from "./money.ts";
import { parseTerms } from "./terms.ts";

function invalid(): never {
  throw new Error("Invalid finance protocol");
}

const id = integer(2147483647);
const revision = integer();
const version = (value: unknown) =>
  Object.is(value, -0) ? invalid() : integer(Number.MAX_SAFE_INTEGER, 0)(value);
const none = (value: unknown): null => (value === null ? null : invalid());
const consent = (value: unknown): true => (value === true ? true : invalid());
const currency = choice(quoteCurrencies);
const amount = { currency, amountMinor: (value: unknown) => Number(money(value)) };
const reason = text(2000);
const provider = shape({ kind: literal("provider"), id });
const company = shape({ kind: literal("company") });
const payee = (value: unknown) =>
  record(value).kind === "company" ? company(value) : provider(value);
const evidence = shape({
  source: choice(["channel", "bank", "provider"] as const),
  reference: uuid,
  contentDigest: digest,
});
const channel = (value: unknown) =>
  typeof value === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(value) ? value : invalid();
// Validate the original reference without applying generic text trimming.
// Channel-specific normalization and deduplication belong to payment verification.
function rawReference(value: unknown) {
  if (typeof value !== "string") return invalid();
  text(256)(value);
  return value;
}

function businessDate(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return invalid();
  instant(value + "T00:00:00Z");
  return value;
}

const base = { protocol: literal("finance-v1"), operationKey: uuid };
const actor = { ...base, expectedActorID: id };
const scope = { caseID: id, expectedCaseRevision: revision };
const staff = { ...actor, ...scope };
const customer = { ...base, expectedCustomerID: id, ...scope };
const fresh = {
  objectID: none,
  expectedRevision: (v: unknown) => (version(v) === 0 ? (0 as const) : invalid()),
};
const existing = { objectID: id, expectedRevision: revision };
const termsRef = { termsVersion: revision, termsDigest: digest, effectiveFingerprint: digest };
const termTarget = { ...existing, ...termsRef };
const period = { startsAt: instant, expiresAt: instant };
const staffTarget = { ...actor, targetStaffID: id, personID: uuid, grantRevision: version };
const customerTarget = { ...staff, targetCustomerID: id, grantRevision: version };
const revoke = { grantID: id, grantRevision: revision, reason };
const payment = { ...amount, occurredAt: instant, payee, evidence };
const review = { ...staff, ...existing, paymentDigest: digest };

const target = {
  sourceVersion: revision,
  lineId: uuid,
  lineRevision: revision,
  installmentID: uuid,
  installmentRevision: revision,
  purpose: choice(["service", "deposit", "collection", "direct"] as const),
  payee,
  beneficiary: (value: unknown) => (value === null ? null : provider(value)),
  ...amount,
};
const allocation = shape({ sourceDetailID: uuid, ...target });
const movement = shape({
  paymentKey: uuid,
  allocationKey: uuid,
  allocationRevision: revision,
  balanceRevision: revision,
  ...target,
});
type Entry = ReturnType<typeof allocation> | ReturnType<typeof movement>;

// A source must be consumed only once within a single atomic request.
// Preserve order, including two distinct allocations to the same installment.
function entries<T extends Entry>(read: (value: unknown) => T) {
  return (value: unknown): T[] => {
    if (
      !Array.isArray(value) ||
      !value.length ||
      Reflect.ownKeys(value).length !== value.length + 1
    )
      return invalid();
    const result: T[] = [];
    const seen = new Set<string>();
    let total = 0n;
    for (let i = 0; i < value.length; i++) {
      const item = Object.getOwnPropertyDescriptor(value, String(i));
      if (!item?.enumerable || !("value" in item)) return invalid();
      const part = read(item.value);
      const key = "sourceDetailID" in part ? part.sourceDetailID : part.allocationKey;
      if (seen.has(key)) return invalid();
      seen.add(key);
      const direct = part.purpose === "direct";
      if (
        direct !== (part.payee.kind === "provider") ||
        (part.purpose === "collection") !== (part.beneficiary !== null)
      )
        return invalid();
      const first = result[0];
      if (
        first &&
        (part.currency !== first.currency ||
          part.payee.kind !== first.payee.kind ||
          (part.payee.kind === "provider" &&
            first.payee.kind === "provider" &&
            part.payee.id !== first.payee.id))
      )
        return invalid();
      total += BigInt(part.amountMinor);
      result.push(part);
    }
    if (read === allocation) balance(total);
    return result;
  };
}
const transfer = {
  ...termsRef,
  payerCustomerID: id,
  expiresAt: instant,
  entries: entries(movement),
};

function correction(value: unknown) {
  const kind = record(value).kind;
  if (kind === "reassign")
    return shape({ kind: literal(kind), targetCaseID: id, expectedTargetCaseRevision: revision })(
      value,
    );
  if (kind === "amend-evidence")
    return shape({ kind: literal(kind), replacement: evidence })(value);
  return shape({ kind: literal("reverse"), ...amount })(value);
}

// Schema declaration order is part of the v1 digest. No open-ended payloads.
const dailyScope = { channel, merchantAccountID: id, payee, currency, businessDate };
export const parseDay = shape(dailyScope);
const staffActions = {
  "bind-person": { ...staffTarget, rosterRef: uuid },
  "grant-staff": {
    ...staffTarget,
    teamID: id,
    scopeCaseID: (value: unknown) => (value === null ? null : id(value)),
    payee,
    capability: choice([
      "manage-grants",
      "register-payment",
      "verify-payment",
      "read-evidence",
      "allocate",
      "review-correction",
      "request-correction",
      "transfer",
      "reconcile",
      "approve-terms",
      "request-refund-for-case",
      "propose-refund",
      "approve-refund",
      "reject-refund",
      "record-service-evidence",
      "propose-payable",
      "approve-payable",
      "dispute-payable",
      "resolve-dispute",
      "adjust-payable",
      "propose-settlement",
      "approve-settlement",
      "cancel-outflow",
      "start-outflow",
      "mark-outflow-unknown",
      "record-outflow",
      "verify-outflow",
      "fail-outflow",
      "record-remittance-return",
      "verify-remittance-return",
      "request-outflow-reversal",
      "review-outflow-reversal",
    ] as const),
    ...period,
  },
  "revoke-staff": { ...staffTarget, ...revoke },
  "grant-customer": {
    ...customerTarget,
    capability: choice([
      "view-funds",
      "submit-payment-evidence",
      "authorize-transfer",
      "request-refund",
      "agree-refund",
    ] as const),
    ...period,
  },
  "revoke-customer": { ...customerTarget, ...revoke },
  "submit-terms": {
    ...staff,
    ...fresh,
    terms: parseTerms,
    previousVersion: version,
    expiresAt: instant,
  },
  "approve-terms": { ...staff, ...termTarget, jointDigest: digest },
  "register-payment": {
    ...staff,
    ...fresh,
    ...payment,
    channel,
    merchantAccountID: id,
    direction: literal("inbound"),
    payerRef: uuid,
    reference: rawReference,
  },
  "verify-payment": { ...review, evidence },
  "reject-payment": { ...review, reason },
  allocate: { ...staff, ...termTarget, batchKey: uuid, entries: entries(allocation) },
  "request-correction": {
    ...staff,
    ...existing,
    originalEventID: id,
    impactDigest: digest,
    reason,
    evidence,
    change: correction,
  },
  "review-correction": {
    ...staff,
    ...existing,
    requestDigest: digest,
    decision: choice(["approve", "reject"] as const),
    reason,
  },
  transfer: { ...staff, ...existing, ...transfer, consentDigest: digest },
  reconcile: {
    ...staff,
    ...fresh,
    ...dailyScope,
    cutoffEventID: id,
    sourceDigest: digest,
  },
};
const customerActions = {
  "sign-supplement": {
    ...customer,
    ...termTarget,
    approvalID: id,
    envelopeDigest: digest,
    agree: consent,
  },
  "submit-payment-evidence": { ...customer, ...fresh, ...payment },
  "authorize-transfer": { ...customer, ...fresh, ...transfer, agree: consent },
  "revoke-transfer": { ...customer, ...existing, consentDigest: digest },
};

type Fields = Record<string, (value: unknown) => unknown>;
type Command<S extends Record<string, Fields>> = {
  [K in keyof S]: { action: K } & { [P in keyof S[K]]: ReturnType<S[K][P]> };
}[keyof S];

function actionKey<T extends object>(actions: T, value: unknown): keyof T & string {
  if (typeof value !== "string" || !Object.hasOwn(actions, value)) return invalid();
  return value as keyof T & string;
}
function parse<S extends Record<string, Fields>>(actions: S, value: unknown): Command<S> {
  const action = actionKey(actions, record(value).action);
  // The own-key check selects exactly the mapped type's corresponding schema.
  return shape({ action: literal(action), ...actions[action] })(value) as Command<S>;
}

// Share readers with separately versioned protocols, never the live action registries.
export {
  actionKey,
  parse as parseAction,
  channel,
  consent,
  evidence,
  id,
  rawReference,
  reason,
  revision,
};
export const financeFields = Object.freeze({
  scope: Object.freeze(scope),
  fresh: Object.freeze(fresh),
  existing: Object.freeze(existing),
  termsRef: Object.freeze(termsRef),
  amount: Object.freeze(amount),
  receipt: Object.freeze({
    operationKey: uuid,
    objectID: id,
    revision,
    resultCode: choice(["recorded", "rejected", "revoked"] as const),
  }),
});

export function parseFinance(value: unknown) {
  const cmd = parse(staffActions, value);
  if ("startsAt" in cmd && cmd.startsAt >= cmd.expiresAt) invalid();
  if (cmd.action === "submit-terms" && cmd.terms.caseID !== cmd.caseID) invalid();
  if (
    cmd.action === "request-correction" &&
    cmd.change.kind === "reassign" &&
    cmd.change.targetCaseID === cmd.caseID
  )
    invalid();
  return cmd;
}

export function parseCustomerFunds(value: unknown) {
  const cmd = parse(customerActions, value);
  if (cmd.action === "authorize-transfer" && cmd.expectedCustomerID !== cmd.payerCustomerID)
    invalid();
  return cmd;
}

const receiptFields = financeFields.receipt;
const staffResult = shape({ action: (v) => actionKey(staffActions, v), ...receiptFields });
const customerResult = shape({ action: (v) => actionKey(customerActions, v), ...receiptFields });
export function parseSafeReceipt(value: unknown) {
  const action = record(value).action;
  return typeof action === "string" && Object.hasOwn(customerActions, action)
    ? customerResult(value)
    : staffResult(value);
}

export function financeReceipt(value: unknown) {
  return staffResult(value);
}
export function customerReceipt(value: unknown) {
  const { action, operationKey, resultCode } = customerResult(value);
  return { action, operationKey, resultCode };
}

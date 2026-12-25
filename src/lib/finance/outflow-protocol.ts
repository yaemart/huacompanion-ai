import { catalogInstant as instant } from "../quote-time.ts";
import {
  text,
  integer,
  choice,
  digest,
  literal,
  nullable,
  record,
  shape,
  uuid,
} from "../quote-v3-fields.ts";
import { balance, priceMinor } from "./money.ts";
import {
  actionKey,
  channel,
  consent,
  evidence,
  financeFields,
  id,
  parseAction,
  rawReference,
  reason,
  revision,
} from "./protocol.ts";

function invalid(): never {
  throw new Error("Invalid outflow protocol");
}

const { scope, fresh, existing, termsRef, amount } = financeFields;
const protocol = literal("finance-outflow-v1");
const base = { protocol, operationKey: uuid, ...scope, ...termsRef };
const staff = { ...base, expectedActorID: id };
const customer = { ...base, expectedCustomerID: id };
const current = { ...staff, ...existing };
const allocation = { allocationKey: uuid, allocationRevision: revision };
const payment = { paymentKey: uuid, ...allocation };
const item = { itemKey: uuid, itemRevision: revision };

const refundAllocation = {
  ...payment,
  balanceRevision: revision,
  destinationRef: uuid,
  ...amount,
};
const surplus = shape({ kind: literal("overpayment"), ...refundAllocation });
const installment = shape({
  kind: literal("installment"),
  ...refundAllocation,
  lineId: uuid,
  sourceVersion: revision,
  lineRevision: revision,
  itemKey: nullable(uuid),
  itemRevision: nullable(revision),
  installmentID: uuid,
  installmentRevision: revision,
});

function refundSource(raw: unknown) {
  if (record(raw).kind === "overpayment") return surplus(raw);
  const source = installment(raw);
  if ((source.itemKey === null) !== (source.itemRevision === null)) invalid();
  return source;
}

const settlementSource = shape({
  payableID: id,
  payableRevision: revision,
  allocationRevision: revision,
  ...amount,
});

// Keep submitted order in the digest. Each source occurs once per atomic intent.
function entries<T extends { currency: string; amountMinor: number }>(
  read: (raw: unknown) => T,
  key: (entry: T) => string | number,
) {
  return (raw: unknown): T[] => {
    if (!Array.isArray(raw) || !raw.length || Reflect.ownKeys(raw).length !== raw.length + 1)
      return invalid();
    const seen = new Set<string | number>();
    const result: T[] = [];
    let total = 0n;
    for (let i = 0; i < raw.length; i++) {
      const field = Object.getOwnPropertyDescriptor(raw, String(i));
      if (!field?.enumerable || !("value" in field)) return invalid();
      const entry = read(field.value);
      const source = key(entry);
      if (seen.has(source) || (i && result[0].currency !== entry.currency)) return invalid();
      seen.add(source);
      total = balance(total + BigInt(entry.amountMinor));
      result.push(entry);
    }
    return result;
  };
}

const request = {
  aftercareKey: uuid,
  aftercareRevision: revision,
  basisDigest: digest,
  refundTermsVersion: revision,
  entries: entries(refundSource, (entry) => entry.allocationKey),
};
const proposal = { ...request, planVersion: revision, expiresAt: instant };
const plan = { ...proposal, planDigest: digest };

export const remittanceAgreement = shape({
  agreementRef: uuid,
  providerID: id,
  destinationRef: uuid,
  validFrom: instant,
  validUntil: instant,
});

export const commissionAgreement = shape({
  contractRef: uuid,
  decisionRef: uuid,
  previousPayableID: nullable(id),
  validFrom: instant,
  validUntil: instant,
  observationSeconds: integer(2147483647, 0),
  rounding: choice(["floor", "half-up"] as const),
  clawback: choice(["recalculate", "full-refund-only"] as const),
  calculation: (raw: unknown) =>
    record(raw).kind === "fixed"
      ? shape({ kind: literal("fixed"), amountMinor: amount.amountMinor })(raw)
      : shape({ kind: literal("percentage"), basisPoints: integer(10000) })(raw),
});

function payableBasis(raw: unknown) {
  const kind = record(raw).kind;
  if (kind === "service")
    return shape({ kind: literal(kind), segmentKey: uuid, ...item, acceptanceDigest: digest })(raw);
  if (kind === "remittance") {
    const source = { kind: literal(kind), ...payment };
    // Legacy read-only facts have no authority to create a new payable.
    if (!Object.hasOwn(record(raw), "agreement")) return shape(source)(raw);
    return shape({ ...source, agreement: remittanceAgreement })(raw);
  }
  const commission = {
    kind: literal("commission"),
    attributionKey: uuid,
    attributionRevision: revision,
    ruleVersion: revision,
  };
  if (!Object.hasOwn(record(raw), "agreement")) return shape(commission)(raw);
  return shape({ ...commission, agreement: commissionAgreement })(raw);
}

export const serviceProof = shape({
  agreementRef: uuid,
  contractVersion: revision,
  priceVersion: revision,
  beneficiaryRef: uuid,
  providerID: id,
  validFrom: instant,
  validUntil: instant,
  currency: amount.currency,
  unit: choice(["hour", "action"] as const),
  unitMinor: amount.amountMinor,
  assignmentID: id,
  executor: text(200),
  from: integer(2147483647, 0),
  to: id,
  acceptanceRef: uuid,
  reviewerID: id,
  acceptedAt: instant,
  disputeRef: uuid,
  dispute: choice(["clear", "open"] as const),
  dueAt: instant,
});
const payable = {
  beneficiaryRef: uuid,
  contractVersion: revision,
  basis: payableBasis,
  basisDigest: digest,
  dueAt: instant,
  ...amount,
};
const settlement = {
  beneficiaryRef: uuid,
  destinationRef: uuid,
  entries: entries(settlementSource, (entry) => entry.payableID),
};
const reservation = { approvalID: id, holdKey: uuid, holdRevision: revision, ...amount };

function hold(raw: unknown) {
  if (record(raw).kind === "refund")
    return shape({ kind: literal("refund"), ...reservation, ...payment, destinationRef: uuid })(
      raw,
    );
  const result = shape({ kind: literal("settlement"), ...reservation, ...settlement })(raw);
  const total = result.entries.reduce((sum, part) => sum + part.amountMinor, 0);
  if (total !== result.amountMinor || result.currency !== result.entries[0].currency) invalid();
  return result;
}

const attempt = { ...current, hold, attemptKey: uuid };
const external = {
  channel,
  merchantAccountID: id,
  reference: rawReference,
  occurredAt: instant,
  ...amount,
  evidence,
};
const returned = { ...current, originalEventID: id, ...allocation, ...external };
const reversal = {
  ...current,
  originalEventID: id,
  sourceKey: uuid,
  impactDigest: digest,
  ...amount,
  reason,
  evidence,
};

// Only the two customer actions may produce a customer-facing receipt.
// Expected identities are preconditions, never grants or authenticated principals.
const customerActions = {
  "request-refund": { ...customer, ...fresh, ...request, reason },
  "agree-refund": { ...customer, ...existing, ...plan, agree: consent },
};
const actions = {
  ...customerActions,
  "request-refund-for-case": { ...staff, ...fresh, ...request, reason },
  "propose-refund": { ...current, ...proposal },
  "approve-refund": { ...current, ...plan, consentDigest: digest },
  "reject-refund": { ...current, ...plan, reason },
  "record-service-evidence": {
    ...staff,
    ...fresh,
    ...item,
    segmentKey: uuid,
    previousDigest: nullable(digest),
    proof: serviceProof,
    attestation: digest,
  },
  "propose-payable": { ...staff, ...fresh, ...payable },
  "approve-payable": { ...current, ...payable, proposalDigest: digest },
  "dispute-payable": { ...current, ...payable, fromMinor: priceMinor, toMinor: priceMinor, reason },
  "resolve-dispute": { ...current, disputeID: id, disputeRevision: revision, evidence, reason },
  "adjust-payable": {
    ...current,
    ...payable,
    direction: choice(["increase", "decrease"] as const),
    triggerEventID: id,
    reason,
  },
  "propose-settlement": { ...staff, ...fresh, ...settlement, expiresAt: instant },
  "approve-settlement": { ...current, ...settlement, expiresAt: instant, proposalDigest: digest },
  "cancel-outflow": { ...current, hold, reason },
  "start-outflow": attempt,
  "mark-outflow-unknown": { ...attempt, reason },
  "record-outflow": { ...attempt, ...external },
  "verify-outflow": { ...attempt, ...external, recordDigest: digest },
  "fail-outflow": { ...attempt, reason, evidence },
  "record-remittance-return": returned,
  "verify-remittance-return": { ...returned, recordDigest: digest },
  "request-outflow-reversal": reversal,
  "review-outflow-reversal": {
    ...reversal,
    requestDigest: digest,
    decision: choice(["approve", "reject"] as const),
  },
};

export const outflowActions = Object.freeze(Object.keys(actions));

export function parseOutflow(raw: unknown) {
  const cmd = parseAction(actions, raw);
  if (
    cmd.action === "dispute-payable" &&
    (cmd.fromMinor >= cmd.toMinor || cmd.toMinor > cmd.amountMinor)
  )
    invalid();
  if (
    (cmd.action === "record-outflow" || cmd.action === "verify-outflow") &&
    (cmd.amountMinor !== cmd.hold.amountMinor || cmd.currency !== cmd.hold.currency)
  )
    invalid();
  return cmd;
}

export const parseOutflowReceipt = shape({
  protocol,
  action: (value) => actionKey(actions, value),
  ...financeFields.receipt,
});

export function safeOutflowReceipt(raw: unknown) {
  const result = parseOutflowReceipt(raw);
  const { action, operationKey, resultCode } = result;
  return Object.hasOwn(customerActions, action) ? { action, operationKey, resultCode } : result;
}

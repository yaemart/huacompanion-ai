import { parseCustomerFunds } from "../../lib/finance/protocol";
import type { TransferConsent } from "../../lib/finance/types";
import { parseDraftPlan } from "../../lib/finance/terms";
import { isDeepStrictEqual } from "node:util";
import {
  quoteV3Literal as literal,
  quoteV3Shape as shape,
  quoteV3Integer as integer,
  quoteV3Choice as choice,
  quoteV3UUID as uuid,
  quoteV3Digest as digest,
  quoteV3Text as text,
  quoteV3Record as record,
} from "../../lib/quote-v3-contract";
import { parseQuoteV3ReviewSets } from "../../lib/quote-v3-protocol";
import { id, resourceFail as fail } from "./resource-contract";

const common = {
  protocol: literal("delivery-amendment-v1"),
  caseID: id,
  quoteID: id,
  quoteRevision: integer(),
  contractFingerprint: digest,
  previousFingerprint: digest,
  expectedActorID: id,
  expectedCaseRevision: integer(),
  operationKey: uuid,
};
const original = {
  itemID: id,
  lineId: uuid,
  expectedItemRevision: id,
  expectedDecisionRevision: integer(2147483647, 0),
};
const newLine = { clientLineKey: text(100) };
const keepOrRemove = shape({ ...original, action: choice(["keep", "remove"] as const) });
const replace = shape({ ...original, action: literal("replace"), ...newLine });
const add = shape({ action: literal("add"), ...newLine });
function entry(v: unknown) {
  const { action } = record(v);
  return action === "add" ? add(v) : action === "replace" ? replace(v) : keepOrRemove(v);
}
const draftFields = {
  ...common,
  action: literal("draft"),
  reason: text(2000),
  mapping(v: unknown) {
    if (
      !Array.isArray(v) ||
      !v.length ||
      v.length > 60 ||
      Reflect.ownKeys(v).length !== v.length + 1
    )
      return fail(400);
    return Array.from(v, entry);
  },
  // Full catalog parsing is done on first write. A receipt remains readable after expiry.
  quote(v: unknown) {
    const raw = record(v);
    if (!isDeepStrictEqual(raw, JSON.parse(JSON.stringify(raw)))) return fail(400);
    return structuredClone(raw);
  },
};
const baseDraft = shape(draftFields);
export function draftInput(
  raw: unknown,
): ReturnType<typeof baseDraft> & { paymentPlan?: ReturnType<typeof parseDraftPlan> } {
  return Object.hasOwn(record(raw), "paymentPlan")
    ? shape({ ...draftFields, paymentPlan: parseDraftPlan })(raw)
    : baseDraft(raw);
}
const target = { ...common, amendmentID: id, expectedRevision: id, fingerprint: digest };
export const submitInput = shape({ ...target, action: literal("submit") });
export const reviewInput = shape({
  ...target,
  action: literal("review"),
  decision: choice(["approved", "rejected"] as const),
  reason: text(2000),
  selfReview: (v: unknown) => (typeof v === "boolean" ? v : fail(400)),
  confirmations: parseQuoteV3ReviewSets,
});
export type Draft = ReturnType<typeof draftInput>;
export type Command = Draft | ReturnType<typeof submitInput> | ReturnType<typeof reviewInput>;

export const sendInput = shape({ ...target, action: literal("send") });
export const withdrawInput = shape({ ...target, action: literal("withdraw"), reason: text(2000) });
const disposition = shape({
  itemID: id,
  acceptCompleted: integer(600000, 0),
  cancelRemaining: integer(600000),
});
const customerFields = {
  protocol: literal("delivery-amendment-confirm-v1"),
  caseID: id,
  amendmentID: id,
  expectedRevision: id,
  expectedCustomerID: id,
  expectedCaseRevision: integer(),
  fingerprint: digest,
  previousFingerprint: digest,
  proposalDigest: digest,
  operationKey: uuid,
  action: choice(["confirm", "decline"] as const),
  explicit: (v: unknown) => (v === true ? true : fail(400)),
  dispositions(v: unknown) {
    if (!Array.isArray(v) || v.length > 30 || Reflect.ownKeys(v).length !== v.length + 1)
      return fail(400);
    return Array.from(v, disposition);
  },
};
const baseCustomer = shape(customerFields);
export function customerInput(raw: unknown): ReturnType<typeof baseCustomer> & {
  envelopeDigest?: string;
  agree?: boolean;
  transferConsent?: TransferConsent;
} {
  if (!Object.hasOwn(record(raw), "envelopeDigest")) return baseCustomer(raw);
  if (record(raw).action === "decline")
    return shape({ ...customerFields, envelopeDigest: digest, action: literal("decline") })(raw);
  const fields = {
    ...customerFields,
    envelopeDigest: digest,
    action: literal("confirm"),
    agree: (v: unknown) => (v === true ? true : fail(400)),
  };
  if (!Object.hasOwn(record(raw), "transferConsent")) return shape(fields)(raw);
  const cmd = shape({
    ...fields,
    transferConsent: (v: unknown) => {
      const c = parseCustomerFunds(v);
      if (c.action !== "authorize-transfer") return fail(400);
      return c;
    },
  })(raw);
  const consent = cmd.transferConsent;
  if (
    consent.expectedCustomerID !== cmd.expectedCustomerID ||
    consent.caseID !== cmd.caseID ||
    consent.expectedCaseRevision !== cmd.expectedCaseRevision ||
    consent.effectiveFingerprint !== cmd.fingerprint ||
    consent.operationKey === cmd.operationKey
  )
    return fail(400);
  return cmd;
}
export type LifecycleCommand = ReturnType<
  typeof sendInput | typeof withdrawInput | typeof customerInput
>;

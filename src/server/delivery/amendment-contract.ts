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
export const draftInput = shape({
  ...common,
  action: literal("draft"),
  reason: text(2000),
  mapping(v) {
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
  quote(v) {
    const raw = record(v);
    if (!isDeepStrictEqual(raw, JSON.parse(JSON.stringify(raw)))) return fail(400);
    return structuredClone(raw);
  },
});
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

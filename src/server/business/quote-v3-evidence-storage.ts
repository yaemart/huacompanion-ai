import type { Payload, PayloadRequest } from "payload";
import {
  quoteV3Shape as shape,
  quoteV3Record as record,
  quoteV3Integer as integer,
  quoteV3Text as text,
  quoteV3Digest as digest,
  quoteV3UUID as uuid,
  quoteV3Choice as choice,
  quoteV3Literal as literal,
} from "../../lib/quote-v3-contract";
import { validateQuoteV3ReviewSets } from "../../lib/quote-v3-protocol";
import { quoteV3StorageSession } from "../../cms/business/quote-v3-trusted";
import { readQuoteV3Stored } from "./quote-v3-storage";
const id = integer(2147483647);
const nullableID = (v: unknown) => (v === null ? null : id(v));
const proof = shape({
  quote: id,
  reviewEvent: id,
  reviewer: id,
  record: shape({
    decision: choice(["approved", "rejected"] as const),
    selfReview: (v) => {
      if (typeof v !== "boolean") throw Error("Invalid self-review flag");
      return v;
    },
    reason: text(2000),
    publicFingerprint: digest,
    privateIntentDigest: digest,
    costDigest: digest,
    required: validateQuoteV3ReviewSets,
    confirmed: validateQuoteV3ReviewSets,
    signature: digest,
  }),
});
function receiptRecord(input: unknown) {
  const action = choice([
    "quote",
    "submit-review",
    "review",
    "send",
    "withdraw",
    "stage",
    "confirm",
  ] as const)(record(input).action);
  return shape({
    protocolDomain: literal("quote-v3"),
    principalKind: choice(["staff", "customer"] as const),
    principalID: id,
    action: literal(action),
    inputDigest: digest,
    epoch: digest,
    resultDigest: digest,
    result: shape({
      case: id,
      quote: nullableID,
      quoteRevision: (v) => (v === null ? null : integer()(v)),
      eventID: id,
      ...(action === "confirm" ? { fingerprint: digest } : {}),
    }),
  })(input);
}
const receipt = shape({
  serviceCase: id,
  quote: nullableID,
  staff: nullableID,
  customer: nullableID,
  operationKey: uuid,
  record: receiptRecord,
});
export async function insertQuoteV3Evidence(
  p: Payload,
  req: PayloadRequest,
  kind: "review" | "receipt",
  input: unknown,
) {
  const db = await quoteV3StorageSession(p, req);
  const data = kind === "review" ? proof(input) : receipt(input);
  if (data.quote !== null) await readQuoteV3Stored(p, req, data.quote);
  await db.execute("SELECT set_config('hua.quote_v3_evidence','on',true)");
  const row = await p.db.create({
    collection: kind === "review" ? "service-quote-v3-review-proofs" : "service-quote-v3-receipts",
    req,
    data: { ...data, ...("result" in data.record ? { event: data.record.result.eventID } : {}) },
  });
  return row.id;
}

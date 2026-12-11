import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import {
  quoteV3Shape as shape,
  quoteV3Record as record,
  quoteV3Integer as integer,
  quoteV3UUID as uuid,
  quoteV3Choice as choice,
  quoteV3Text as text,
} from "../../lib/quote-v3-contract";
import { validateQuoteV3PrivateBundle } from "../../lib/quote-v3-protocol";
import { quoteV3StorageSession } from "../../cms/business/quote-v3-trusted";
import { executeSQL } from "../db-types";
import { readQuoteV3Stored } from "./quote-v3-storage";
const id = integer(2147483647);
const nullableID = (v: unknown) => (v === null ? null : id(v));
const proof = shape({ quote: id, reviewEvent: id, reviewer: id, record });
const receipt = (value: unknown) =>
  shape({
    serviceCase: id,
    quote: nullableID,
    staff: nullableID,
    customer: nullableID,
    operationKey: uuid,
    record,
    ...(Object.hasOwn(record(value), "intentReason") ? { intentReason: text(2000) } : {}),
  })(value);
export async function insertQuoteV3Evidence(
  p: Payload,
  req: PayloadRequest,
  kind: "review" | "receipt",
  input: unknown,
) {
  const db = await quoteV3StorageSession(p, req);
  choice(["review", "receipt"] as const)(kind);
  const data = kind === "review" ? proof(input) : receipt(input);
  if (data.quote !== null) {
    const quote = await readQuoteV3Stored(p, req, data.quote);
    const result = await executeSQL(
      p,
      (await req.transactionID)!,
      sql`SELECT quote_v3_evidence_state(${data.quote}) s`,
    );
    const state = record(result.rows[0].s);
    validateQuoteV3PrivateBundle({ quote, teamID: state.teamID, lines: state.lines });
  }
  // Signed material is preserved verbatim; SQL owns record shape and binding validation.
  const event = kind === "receipt" ? id(record(data.record.result).eventID) : undefined;
  await db.execute("SELECT set_config('hua.quote_v3_evidence','on',true)");
  const row = await p.db.create({
    collection: kind === "review" ? "service-quote-v3-review-proofs" : "service-quote-v3-receipts",
    req,
    data: { ...data, ...(event === undefined ? {} : { event }) },
  });
  return row.id;
}

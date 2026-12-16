import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import type { ServiceEvent, ServiceQuote, ServiceQuoteV3Receipt } from "../../../payload-types";
import { CrmError } from "../../lib/crm";
import {
  quoteV3Choice,
  quoteV3Digest,
  quoteV3Integer,
  quoteV3Shape,
  quoteV3UUID,
  validateQuoteV3Stored,
} from "../../lib/quote-v3-contract";
import { executeSQL } from "../db-types";
import { publishedQuoteFields } from "../business/quote-v3-projection";
import { verifyQuoteV3ReportingEvent } from "../business/quote-v3-receipts";
import {
  quoteSnapshotEnvironmentMatches,
  quoteSnapshotReleased,
} from "../business/quote-v3-release";
import { quoteV3Transaction, QuoteV3CommitUnknown } from "../business/quote-v3-transaction";

const id = quoteV3Integer(2147483647);
const readIdentity = quoteV3Shape({
  caseID: id,
  actorKind: quoteV3Choice(["staff", "customer"] as const),
  actorID: id,
  operationKey: quoteV3UUID,
  inputDigest: quoteV3Digest,
});
const readResult = quoteV3Shape({ batchID: id, eventID: id });
type Identity = ReturnType<typeof readIdentity>;
type Result = ReturnType<typeof readResult>;
const unavailable = (): never => {
  throw new CrmError("交付存储暂不可核实", 503);
};

export function deliveryEnvironmentMatches() {
  const run = process.env.HUA_DELIVERY_STORAGE_RUN_ID;
  return Boolean(
    run && run === process.env.HUA_QUOTE_SNAPSHOT_RUN_ID && quoteSnapshotEnvironmentMatches(),
  );
}

function runToken() {
  const token = process.env.HUA_DELIVERY_STORAGE_RUN_ID;
  if (!token || !deliveryEnvironmentMatches()) return unavailable();
  return token;
}

async function checkOwner(p: Payload, req: PayloadRequest, token: string) {
  if (runToken() !== token || !(await quoteSnapshotReleased(p, req))) unavailable();
  const result = await executeSQL(
    p,
    await req.transactionID!,
    sql`SELECT delivery_storage_owner(${token}) AS owned`,
  );
  if (result.rows[0]?.owned !== true) unavailable();
}

function signature(p: Payload, i: Identity, result: Result) {
  return createHmac("sha256", p.secret)
    .update(
      JSON.stringify([
        "delivery-itemize-receipt-v1",
        i.caseID,
        i.actorKind,
        i.actorID,
        i.operationKey,
        i.inputDigest,
        result.batchID,
        result.eventID,
      ]),
    )
    .digest("hex");
}

export function verifyDeliveryReceiptSignature(
  p: Payload,
  identity: unknown,
  result: unknown,
  stored: unknown,
) {
  try {
    const expected = signature(p, readIdentity(identity), readResult(result));
    return timingSafeEqual(Buffer.from(quoteV3Digest(stored), "hex"), Buffer.from(expected, "hex"));
  } catch {
    return false;
  }
}

async function checkConfirmation(p: Payload, req: PayloadRequest, batchID: number) {
  const origin = (
    await executeSQL(
      p,
      await req.transactionID!,
      sql`
    SELECT quote_id,confirmation_event_id FROM delivery_batches WHERE id=${batchID}`,
    )
  ).rows[0];
  if (!origin) return unavailable();
  const q = await p.db.findOne<ServiceQuote>({
    collection: "service-quotes",
    req,
    where: { id: { equals: origin.quote_id } },
    select: publishedQuoteFields,
  });
  const e = await p.db.findOne<ServiceEvent>({
    collection: "service-events",
    req,
    where: { id: { equals: origin.confirmation_event_id } },
  });
  const receipts = await p.db.find<ServiceQuoteV3Receipt>({
    collection: "service-quote-v3-receipts",
    req,
    limit: 2,
    where: { event: { equals: origin.confirmation_event_id } },
  });
  if (
    !q ||
    !e ||
    receipts.docs.length !== 1 ||
    validateQuoteV3Stored(q).id !== origin.quote_id ||
    verifyQuoteV3ReportingEvent(p, q, e, receipts.docs[0]) !== "confirm"
  )
    unavailable();
}

export async function readDeliveryTransaction<T>(
  p: Payload,
  read: (req: PayloadRequest) => Promise<T>,
) {
  const token = runToken();
  return quoteV3Transaction(
    p,
    async (req) => {
      await checkOwner(p, req, token);
      const value = await read(req);
      await checkOwner(p, req, token);
      return value;
    },
    { readOnly: true },
  );
}

/** Internal evidence lookup. The command/read layer must first establish current access. */
export async function readDeliveryReceipt(p: Payload, identity: Identity): Promise<Result | null> {
  return readDeliveryTransaction(p, (req) => readDeliveryReceiptInTransaction(p, req, identity));
}

export async function readDeliveryReceiptInTransaction(
  p: Payload,
  req: PayloadRequest,
  identity: Identity,
): Promise<Result | null> {
  const i = readIdentity(identity);
  const actor = i.actorKind === "staff" ? sql`staff_id` : sql`customer_id`;
  const alternate =
    i.actorKind === "staff"
      ? sql`
      UNION ALL SELECT r.service_case_id,k.input_digest,r.batch_id,k.event_id,k.signature
      FROM delivery_itemize_keys k JOIN delivery_receipts r ON r.event_id=k.event_id
      WHERE k.staff_id=${i.actorID} AND k.operation_key=${i.operationKey}`
      : sql``;
  const { rows } = await executeSQL(
    p,
    await req.transactionID!,
    sql`
      SELECT service_case_id,input_digest,batch_id,event_id,signature FROM delivery_receipts
        WHERE ${actor}=${i.actorID} AND operation_key=${i.operationKey} ${alternate}`,
  );
  if (!rows.length) return null;
  if (rows.length !== 1) return unavailable();
  const row = rows[0];
  let result: Result;
  let stored: Identity;
  try {
    stored = readIdentity({ ...i, caseID: row.service_case_id, inputDigest: row.input_digest });
    result = readResult({ batchID: row.batch_id, eventID: row.event_id });
    if (!verifyDeliveryReceiptSignature(p, stored, result, row.signature)) return unavailable();
  } catch {
    return unavailable();
  }
  if (stored.caseID !== i.caseID || stored.inputDigest !== i.inputDigest)
    throw new CrmError("交付原键与请求不一致", 409);
  return result;
}

export class DeliveryCommitUnknown extends CrmError {
  readonly outcome = "unknown";
  constructor() {
    super("交付提交结果尚未核实，请保留原请求及原键", 503);
  }
}

/** The caller must independently verify its own signed command receipt after commit. */
export async function deliveryWrite<T>(p: Payload, write: (req: PayloadRequest) => Promise<T>) {
  const token = runToken();
  return quoteV3Transaction(p, async (req) => {
    await checkOwner(p, req, token);
    await executeSQL(
      p,
      await req.transactionID!,
      sql`SELECT set_config('hua.delivery_run',${token},true)`,
    );
    const result = await write(req);
    await checkOwner(p, req, token);
    return result;
  });
}

/** A trusted service supplies the authenticated actor, canonical input digest and in-transaction business checks. */
export async function withDeliveryTransaction(
  p: Payload,
  identity: Identity,
  write: (req: PayloadRequest) => Promise<Result | { existing: Result } | { alternate: Result }>,
): Promise<Result> {
  const i = readIdentity(identity);
  const token = runToken();
  let expected: Result | undefined;
  try {
    const existing = await quoteV3Transaction(p, async (req) => {
      await checkOwner(p, req, token);
      const session = await req.transactionID!;
      await executeSQL(p, session, sql`SELECT set_config('hua.delivery_run',${token},true)`);
      const outcome = await write(req);
      if ("existing" in outcome) {
        await checkOwner(p, req, token);
        return readResult(outcome.existing);
      }
      const result = readResult("alternate" in outcome ? outcome.alternate : outcome);
      await checkConfirmation(p, req, result.batchID);
      await checkOwner(p, req, token);
      if ("alternate" in outcome) {
        if (i.actorKind !== "staff") return unavailable();
        await executeSQL(
          p,
          session,
          sql`INSERT INTO delivery_itemize_keys
          (staff_id,operation_key,event_id,input_digest,signature)
          VALUES(${i.actorID},${i.operationKey},${result.eventID},${i.inputDigest},${signature(p, i, result)})`,
        );
      } else
        await executeSQL(
          p,
          session,
          sql`INSERT INTO delivery_receipts
        (batch_id,service_case_id,event_id,staff_id,customer_id,operation_key,input_digest,signature)
        VALUES (${result.batchID},${i.caseID},${result.eventID},${i.actorKind === "staff" ? i.actorID : null},
          ${i.actorKind === "customer" ? i.actorID : null},${i.operationKey},${i.inputDigest},${signature(p, i, result)})`,
        );
      expected = result;
      return null;
    });
    if (existing) return existing;
  } catch (error) {
    if (!(error instanceof QuoteV3CommitUnknown) || !expected) throw error;
  }
  try {
    const stored = await readDeliveryReceipt(p, i);
    if (
      stored &&
      expected &&
      stored.batchID === expected.batchID &&
      stored.eventID === expected.eventID
    )
      return stored;
  } catch {
    // A committed write with unavailable independent evidence must remain recoverable by its original key.
  }
  throw new DeliveryCommitUnknown();
}

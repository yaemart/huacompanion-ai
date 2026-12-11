import { createHash } from "node:crypto";
import type { Payload } from "payload";
import type { ServiceQuote } from "../../../payload-types";
import { sql } from "@payloadcms/db-postgres";
import { relationID } from "../../cms/access";
import { canConfirmQuote, validateQuote } from "../../lib/business";
import { canonicalAccessBody } from "../../lib/customer-access";
import { ContentError } from "../content/service";
import { executeSQL } from "../db-types";
import { keyOf } from "../support/service";
import { recordCustomerQuoteConfirmation } from "../business/service";
import { assertLegacyQuoteProtocol } from "../business/quote-v3-legacy-guard";
import { customerOwnsInquiry, type CustomerIdentity } from "./service";
import type { TxReq } from "./access-types";
import { accessTransaction } from "./access-transaction";
import { currentAccessCustomer } from "./access-auth";
import { hasBusinessCapability, accessTrack } from "./access-read";
import { readAccessReceipt, writeAccessReceipt } from "./access-receipt";
export type AccessConfirmInput = {
  action: "confirm";
  quote: number;
  key: string;
  expectedCustomerID: number;
  expectedQuoteUpdatedAt: string;
  confirmationTrack?: "legacy";
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const id = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
const fields = (value: unknown, names: string[]): value is Record<string, unknown> =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
  Reflect.ownKeys(value).length === names.length &&
  Reflect.ownKeys(value).every((key) => typeof key === "string" && names.includes(key));
function parse(raw: unknown, track: "v1" | "legacy"): AccessConfirmInput {
  if (
    !fields(raw, [
      "action",
      "quote",
      "key",
      "expectedCustomerID",
      "expectedQuoteUpdatedAt",
      ...(track === "legacy" ? ["confirmationTrack"] : []),
    ]) ||
    (track === "legacy" && raw.confirmationTrack !== "legacy") ||
    raw.action !== "confirm" ||
    !id(raw.quote) ||
    !id(raw.expectedCustomerID) ||
    typeof raw.expectedQuoteUpdatedAt !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(raw.expectedQuoteUpdatedAt) ||
    !Number.isFinite(Date.parse(raw.expectedQuoteUpdatedAt)) ||
    new Date(raw.expectedQuoteUpdatedAt).toISOString() !== raw.expectedQuoteUpdatedAt
  )
    throw new ContentError("确认请求无效", 400);
  const key = keyOf(raw.key);
  return {
    action: "confirm",
    quote: raw.quote,
    expectedCustomerID: raw.expectedCustomerID,
    expectedQuoteUpdatedAt: raw.expectedQuoteUpdatedAt,
    key: uuid.test(key) ? key.toLowerCase() : key,
    ...(track === "legacy" ? { confirmationTrack: "legacy" as const } : {}),
  };
}
function receiptKey(key: string): string {
  if (uuid.test(key)) return key;
  const h = createHash("sha256").update(`legacy-quote-receipt-v1:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
async function confirmationEvents(p: Payload, customerID: number, key: string, req: TxReq) {
  const dedupe = `customer:${customerID}:${key}`;
  if (!uuid.test(key))
    return (
      await p.find({
        collection: "service-events",
        where: { dedupe: { equals: dedupe } },
        limit: 1,
        depth: 0,
        req,
      })
    ).docs;
  const matches = await executeSQL(
    p,
    (await req.transactionID)!,
    sql`
    SELECT id FROM service_events WHERE customer_id=${customerID} AND lower(dedupe)=${dedupe}
    ORDER BY id LIMIT 2`,
  );
  const events = [];
  for (const row of matches.rows)
    events.push(
      await p.findByID({
        collection: "service-events",
        id: Number(row.id),
        depth: 0,
        req,
        disableErrors: true,
      }),
    );
  return events;
}
export async function confirmAccessQuote(p: Payload, customer: CustomerIdentity, input: unknown) {
  return accessTransaction(p, "write", (req) =>
    confirmAccessWithinTransaction(p, customer, input, req),
  );
}
export async function confirmAccessWithinTransaction(
  p: Payload,
  customer: CustomerIdentity,
  raw: unknown,
  req: TxReq,
  track: "v1" | "legacy" = "v1",
) {
  if (!(await req.transactionID)) throw new ContentError("确认需要事务", 503);
  const held = await executeSQL(
    p,
    (await req.transactionID)!,
    sql`
    SELECT current_setting('transaction_read_only') AS ro, count(DISTINCT objid)::int AS n FROM pg_locks
    WHERE locktype='advisory' AND pid=pg_backend_pid() AND granted AND mode='ExclusiveLock'
      AND classid=0 AND objsubid=1 AND objid IN (726281,726283,726272)`,
  );
  if (held.rows[0].n !== 3 || held.rows[0].ro !== "off")
    throw new ContentError("确认需要完整锁协议", 503);
  const input = parse(raw, track);
  await currentAccessCustomer(p, customer, req);
  if (input.expectedCustomerID !== customer.id) throw new ContentError("客户不匹配", 403);
  if ((await accessTrack(p, customer.id, req)) !== track) throw new ContentError("业务不可用", 404);
  const quote = await p.db.findOne<ServiceQuote>({
    collection: "service-quotes",
    where: { id: { equals: input.quote } },
    req,
  });
  const caseID = relationID(quote?.serviceCase);
  if (
    !quote ||
    !caseID ||
    (track === "v1" &&
      !(await hasBusinessCapability(
        p,
        customer.id,
        { kind: "service-case", id: caseID },
        "confirm-quote",
        req,
      )))
  )
    throw new ContentError("报价不可用", 404);
  const c = await p.findByID({ collection: "service-cases", id: caseID, depth: 0, req });
  if (track === "legacy") {
    try {
      await customerOwnsInquiry(p, customer, relationID(c.inquiry), req);
    } catch (e) {
      if (e instanceof ContentError && e.status === 404) throw new ContentError("报价不可用", 404);
      throw e;
    }
  }
  assertLegacyQuoteProtocol(quote);
  if (quote.status === "draft" || !quote.sentAt) throw new ContentError("报价不可用", 404);
  const canonical = canonicalAccessBody(input),
    principal = { kind: "customer" as const, id: customer.id },
    operationKey = receiptKey(input.key);
  const prior = await readAccessReceipt(p, principal, operationKey, canonical, req);
  const dedupe = `customer:${customer.id}:${input.key}`;
  if (
    prior !== null &&
    (!fields(prior, ["case", "quote", "eventID", "revision"]) ||
      prior.case !== c.id ||
      prior.quote !== quote.id ||
      !id(prior.eventID) ||
      prior.revision !== quote.revision)
  )
    throw new ContentError("回执不可用", 503);
  const events =
    prior !== null
      ? [
          await p.findByID({
            collection: "service-events",
            id: (prior as { eventID: number }).eventID,
            depth: 0,
            req,
            disableErrors: true,
          }),
        ]
      : await confirmationEvents(p, customer.id, input.key, req);
  const event = events[0];
  if (prior !== null || event) {
    const detail = event?.detail as {
      quote?: unknown;
      revision?: unknown;
      accessConfirmation?: unknown;
    } | null;
    if (
      events.length !== 1 ||
      !event ||
      event.action !== "confirm" ||
      relationID(event.customer) !== customer.id ||
      relationID(event.serviceCase) !== c.id ||
      !event.dedupe.startsWith(`customer:${customer.id}:`) ||
      (uuid.test(input.key) ? event.dedupe.toLowerCase() : event.dedupe) !== dedupe ||
      detail?.quote !== quote.id ||
      detail.revision !== quote.revision ||
      relationID(quote.confirmedBy) !== customer.id ||
      !quote.confirmedAt ||
      !Number.isFinite(Date.parse(quote.confirmedAt))
    )
      throw new ContentError("确认历史不可用", prior !== null ? 503 : 409);
    if (prior === null) {
      if (detail.accessConfirmation) throw new ContentError("确认回执缺失", 503);
      if (input.expectedQuoteUpdatedAt !== quote.updatedAt)
        throw new ContentError("报价已变化", 409);
      await writeAccessReceipt(
        p,
        principal,
        operationKey,
        canonical,
        { case: c.id, quote: quote.id, eventID: event.id, revision: quote.revision },
        req,
      );
    }
    return { case: c.id, quote: quote.id, duplicate: true };
  }
  if (!uuid.test(input.key)) throw new ContentError("新确认需要UUID请求键", 400);
  if (
    quote.updatedAt !== input.expectedQuoteUpdatedAt ||
    c.stage !== "awaiting-confirmation" ||
    !canConfirmQuote(quote, relationID(c.latestQuote))
  )
    throw new ContentError("报价已变化", 409);
  try {
    if (
      validateQuote(quote).totalMinor !== quote.totalMinor ||
      !Number.isSafeInteger(quote.revision) ||
      quote.revision < 1
    )
      throw Error();
  } catch {
    throw new ContentError("报价内容需重新核实", 409);
  }
  const result = await recordCustomerQuoteConfirmation(p, customer, quote, c, dedupe, req, true);
  await writeAccessReceipt(p, principal, operationKey, canonical, result, req);
  return { case: result.case, quote: result.quote };
}

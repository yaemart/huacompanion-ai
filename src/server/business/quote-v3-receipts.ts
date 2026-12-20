import { verifiedBinding } from "../finance/binding";
import { deliveryContext } from "../delivery/resource-transaction";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Payload, PayloadRequest } from "payload";
import { sql } from "@payloadcms/db-postgres";
import type { ServiceEvent, ServiceQuote, ServiceQuoteV3Receipt } from "../../../payload-types";
import {
  canRetainQuoteV3Confirmation,
  quoteV3Record as record,
  quoteV3Shape as shape,
  quoteV3Integer as integer,
  quoteV3UUID as uuid,
  quoteV3Choice as choice,
  quoteV3Digest as digest,
  quoteV3Literal as literal,
} from "../../lib/quote-v3-contract";
import { CrmError } from "../../lib/crm";
import { isAdmin, isManager, relationID } from "../../cms/access";
import { currentNativeActor, type CrmActor } from "../crm/access";
import { currentQuoteV3Customer, type QuoteV3CustomerPrincipal } from "../customer/quote-v3-auth";
import { requireAccessTarget } from "../customer/access-auth";
import { accessTrack, hasBusinessCapability } from "../customer/access-read";
import { customerOwnsInquiry } from "../customer/service";
import { executeSQL } from "../db-types";
import {
  quoteV3Session,
  quoteV3Transaction,
  registerQuoteV3CommitVerification,
} from "./quote-v3-transaction";
import { readQuoteV3Stored } from "./quote-v3-storage";
import { insertQuoteV3Evidence } from "./quote-v3-evidence-storage";
import { quoteCatalogContext } from "./quote-v3-catalog";
import { verifyQuoteV3ReviewProof } from "./quote-v3-revalidate";

type Principal = CrmActor | QuoteV3CustomerPrincipal;
type Row = Omit<ServiceQuoteV3Receipt, "id">;
const id = integer(2147483647);
const nullable = (value: unknown) => (value === null ? null : id(value));
const action = choice([
  "quote",
  "submit-review",
  "review",
  "send",
  "withdraw",
  "stage",
  "confirm",
] as const);
const hash = (p: Payload, domain: string, ...parts: unknown[]) =>
  createHmac("sha256", p.secret)
    .update(JSON.stringify([domain, ...parts]))
    .digest("hex");
const equal = (value: unknown, expected: string) =>
  typeof value === "string" &&
  /^[a-f0-9]{64}$/.test(value) &&
  timingSafeEqual(Buffer.from(value, "hex"), Buffer.from(expected, "hex"));
const fail = (status = 503): never => {
  throw new CrmError("报价回执不可用，请保留原请求核实", status);
};
const envelope = shape({
  protocolDomain: literal("quote-v3"),
  principalKind: choice(["staff", "customer"] as const),
  principalID: id,
  action,
  inputDigest: digest,
  epoch: digest,
  resultDigest: digest,
  result: record,
});
function result(value: unknown, operation: string) {
  const row = shape({
    case: id,
    quote: nullable,
    quoteRevision: (v) => (v === null ? null : integer()(v)),
    eventID: id,
    ...(operation === "confirm" ? { fingerprint: digest } : {}),
  })(value);
  if (
    (operation === "stage") !== (row.quote === null) ||
    (row.quote === null) !== (row.quoteRevision === null)
  )
    fail();
  return row;
}
const proofs = new WeakMap<
  object,
  {
    p: Payload;
    req: PayloadRequest;
    principal: Principal;
    canonical: string;
    output: ReturnType<typeof result>;
  }
>();
export function requireQuoteV3CommitEvidence(p: Payload, req: PayloadRequest, evidence: object) {
  const proof = proofs.get(evidence);
  if (!proof || proof.p !== p || proof.req !== req) return fail();
  return evidence;
}
export async function verifyQuoteV3CommitEvidence(p: Payload, evidence: object): Promise<void> {
  const proof = proofs.get(evidence);
  if (!proof || proof.p !== p) return fail();
  const saved = await quoteV3Transaction(
    p,
    (req) => readQuoteV3Receipt(p, proof.principal, proof.canonical, req),
    { readOnly: true },
  );
  if (JSON.stringify(saved) !== JSON.stringify(proof.output)) fail();
}
function physicalID(value: unknown, status = 503) {
  try {
    return id(relationID(value));
  } catch {
    return fail(status);
  }
}
async function quoteCase(p: Payload, req: PayloadRequest, value: number) {
  const row = await p.db
    .findOne<Pick<ServiceQuote, "id" | "serviceCase" | "lineFormat">>({
      collection: "service-quotes",
      where: { id: { equals: value } },
      select: { id: true, serviceCase: true, lineFormat: true },
      req,
    })
    .catch(() => fail());
  if (!row || row.lineFormat !== 3) return fail(404);
  return physicalID(row.serviceCase, 404);
}
async function context(p: Payload, principal: Principal, canonical: string, req: PayloadRequest) {
  await quoteV3Session(p, req);
  let body: Record<string, unknown>;
  try {
    body = record(JSON.parse(canonical));
    if (JSON.stringify(body) !== canonical) fail(400);
  } catch {
    return fail(400);
  }
  const staff = "kind" in principal ? null : await currentNativeActor(p, principal, req);
  const actor =
    staff ?? (await currentQuoteV3Customer(p, principal as QuoteV3CustomerPrincipal, req));
  const kind = staff ? "staff" : "customer";
  const operation = action(body.action);
  if (
    staff &&
    operation === "review" &&
    (!isManager(staff) || (body.selfReview === true && !isAdmin(staff)))
  )
    fail(403);
  if (
    (kind === "customer") !== (operation === "confirm") ||
    body[staff ? "expectedActorID" : "expectedCustomerID"] !== actor.id
  )
    fail(403);
  if (
    staff
      ? body.protocol !== "quote-v3"
      : body.confirmationVersion !== 2 && body.confirmationVersion !== 3
  )
    fail(400);
  const key = uuid(body[staff ? "operationKey" : "key"]);
  const quote = operation === "quote" ? undefined : operation === "stage" ? null : id(body.quote);
  const caseID = staff ? id(body.caseID) : await quoteCase(p, req, quote!);
  const authorize = async (target: number) => {
    if (staff) await requireAccessTarget(p, staff, { kind: "service-case", id: target }, req);
    else {
      const track = await accessTrack(p, actor.id, req);
      if (track !== (body.confirmationTrack ?? "v1")) fail(404);
      if (track === "v1") {
        if (
          !(await hasBusinessCapability(
            p,
            actor.id,
            { kind: "service-case", id: target },
            "confirm-quote",
            req,
          ))
        )
          fail(404);
      } else {
        const c = await p.findByID({ collection: "service-cases", id: target, depth: 0, req });
        await customerOwnsInquiry(p, actor, relationID(c.inquiry), req);
      }
    }
  };
  await authorize(caseID);
  if (staff && quote && (await quoteCase(p, req, quote)) !== caseID) fail(404);
  return { body, kind, id: actor.id, key, operation, quote, caseID, authorize };
}
const eventDetail = shape({
  protocol: literal("quote-v3"),
  quote: nullable,
  quoteRevision: (v) => (v === null ? null : integer()(v)),
  contractFingerprint: (v) => (v === null ? null : digest(v)),
  code: (v) => (typeof v === "string" && v.length > 0 && v.length <= 100 ? v : fail()),
});
async function signature(
  p: Payload,
  row: Row,
  req: PayloadRequest,
  expectedCode?: { code: unknown },
) {
  const r = envelope(row.record);
  const output = result(r.result, r.action);
  const eventID = id(relationID(row.event));
  if (expectedCode)
    await executeSQL(
      p,
      (await req.transactionID)!,
      sql`SELECT id FROM service_events WHERE id=${eventID} FOR UPDATE`,
    );
  const e = await p.db.findOne<ServiceEvent>({
    collection: "service-events",
    where: { id: { equals: eventID } },
    req,
  });
  if (!e) return fail();
  const detail = eventDetail(e.detail);
  const quote = relationID(row.quote);
  if (expectedCode?.code !== undefined && detail.code !== expectedCode.code) fail();
  const fingerprint = quote ? (await readQuoteV3Stored(p, req, quote)).contractFingerprint : null;
  if (r.action === "send") {
    if (!quote) return fail();
    const sent = await p.db.findOne<ServiceQuote>({
      collection: "service-quotes",
      where: { id: { equals: quote } },
      select: { status: true, sentAt: true },
      req,
    });
    if (
      !sent ||
      !["sent", "accepted", "superseded", "withdrawn"].includes(sent.status) ||
      sent.sentAt !== e.createdAt
    )
      return fail();
  }
  if (r.action === "confirm") {
    const confirmed = await p.db.findOne<ServiceQuote>({
      collection: "service-quotes",
      where: { id: { equals: quote } },
      req,
      select: { status: true, confirmedBy: true, confirmedAt: true },
    });
    if (
      !confirmed ||
      !canRetainQuoteV3Confirmation(confirmed.status) ||
      relationID(confirmed.confirmedBy) !== r.principalID ||
      confirmed.confirmedAt !== e.createdAt
    )
      return fail();
  }
  return resultSignature(p, row, r, output, fingerprint, e, detail);
}

function resultSignature(
  p: Payload,
  row: Row,
  r: ReturnType<typeof envelope>,
  output: ReturnType<typeof result>,
  fingerprint: string | null,
  e: ServiceEvent,
  detail: ReturnType<typeof eventDetail>,
) {
  return hash(
    p,
    "quote-v3-receipt-result",
    row.serviceCase,
    row.quote,
    row.event,
    row.staff ?? null,
    row.customer ?? null,
    row.operationKey,
    r.protocolDomain,
    r.principalKind,
    r.principalID,
    r.action,
    r.inputDigest,
    r.epoch,
    [output.case, output.quote, output.quoteRevision, output.eventID, output.fingerprint ?? null],
    fingerprint,
    [
      e.serviceCase,
      e.dedupe,
      e.action,
      e.actor ?? null,
      e.customer ?? null,
      e.reason ?? null,
      detail.protocol,
      detail.quote,
      detail.quoteRevision,
      detail.contractFingerprint,
      detail.code,
    ],
    ...(r.action === "send" ? [[e.createdAt, e.updatedAt]] : []),
    ...(row.intentReason == null ? [] : [["quote-v3-intent-reason", row.intentReason]]),
  );
}
/** Read-only reporting uses the original event and receipt, without replaying a command. */
export function verifyQuoteV3ReportingEvent(
  p: Payload,
  q: ServiceQuote,
  e: ServiceEvent,
  row: Row,
) {
  const r = envelope(row.record);
  const output = result(r.result, r.action);
  const detail = eventDetail(e.detail);
  const confirm = r.action === "confirm";
  // The original signature covers the actor, operation key, result and event body.
  if (
    (!confirm && r.action !== "send") ||
    e.action !== r.action ||
    row.event !== e.id ||
    row.quote !== q.id ||
    row.serviceCase !== q.serviceCase ||
    output.case !== q.serviceCase ||
    output.quote !== q.id ||
    output.quoteRevision !== q.revision ||
    output.eventID !== e.id ||
    detail.code !== (confirm ? "accepted" : "sent") ||
    detail.contractFingerprint !== q.contractFingerprint
  )
    fail();
  if (
    !q.contractFingerprint ||
    !equal(r.epoch, hash(p, "quote-v3-receipt-epoch")) ||
    !equal(r.resultDigest, resultSignature(p, row, r, output, q.contractFingerprint, e, detail))
  )
    fail();
  if (confirm) {
    if (
      !canRetainQuoteV3Confirmation(q.status) ||
      q.confirmedAt !== e.createdAt ||
      q.confirmedBy !== r.principalID ||
      output.fingerprint !== q.contractFingerprint
    )
      fail();
  } else if (q.sentAt !== e.createdAt) fail();
  return confirm ? "confirm" : "send";
}

async function requireCustomerVisibleQuote(p: Payload, req: PayloadRequest, quoteID: number) {
  const visible = await p.db.findOne<ServiceQuote>({
    collection: "service-quotes",
    where: { id: { equals: quoteID } },
    select: { status: true, sentAt: true },
    req,
  });
  if (!visible || visible.id !== quoteID) return fail();
  if (!visible.sentAt || visible.status === "draft") return fail(404);
}
export async function readQuoteV3Receipt(
  p: Payload,
  principal: Principal,
  canonical: string,
  req: PayloadRequest,
) {
  const c = await context(p, principal, canonical, req);
  const row = await p.db
    .findOne<ServiceQuoteV3Receipt>({
      collection: "service-quote-v3-receipts",
      req,
      where: { and: [{ [c.kind]: { equals: c.id } }, { operationKey: { equals: c.key } }] },
    })
    .catch(() => fail());
  if (!row) return null;
  if (c.kind === "customer" && relationID(row.quote) !== c.quote)
    await requireCustomerVisibleQuote(p, req, id(c.quote));
  await c.authorize(physicalID(row.serviceCase));
  let r: ReturnType<typeof envelope>;
  try {
    r = envelope(row.record);
    if (
      !equal(r.epoch, hash(p, "quote-v3-receipt-epoch")) ||
      !equal(r.resultDigest, await signature(p, row, req)) ||
      r.principalKind !== c.kind ||
      r.principalID !== c.id ||
      row.operationKey !== c.key ||
      relationID(row[c.kind]) !== c.id
    )
      return fail();
  } catch {
    return fail();
  }
  if (!equal(r.inputDigest, hash(p, "quote-v3-receipt-input", c.kind, c.id, c.key, canonical)))
    fail(409);
  const output = result(r.result, r.action);
  if (c.kind === "customer" && c.body.confirmationVersion === 3) {
    const session = await quoteV3Session(p, req);
    const binding = await verifiedBinding(
      await deliveryContext(p, req, session.readOnly),
      id(output.quote),
      output.eventID,
    );
    if (
      binding.customerID !== c.id ||
      binding.key !== c.key ||
      binding.financeEvent !== null ||
      binding.envelope !== c.body.envelopeDigest
    )
      return fail();
  }
  if (c.operation === "review" || c.operation === "send") {
    if ("kind" in principal) return fail();
    const current = await p.findByID({
      collection: "service-cases",
      id: c.caseID,
      select: { revision: true },
      req,
    });
    const scope = await quoteCatalogContext(
      p,
      principal,
      {
        expectedActorID: c.id,
        caseID: c.caseID,
        expectedCaseRevision: current.revision,
      },
      req,
    );
    await verifyQuoteV3ReviewProof(
      p,
      principal,
      req,
      scope,
      physicalID(row.quote),
      c.operation === "review" ? output.eventID : undefined,
    );
  }
  return output;
}
export async function readQuoteV3ConfirmationState(
  p: Payload,
  principal: QuoteV3CustomerPrincipal,
  canonical: string,
  req: PayloadRequest,
) {
  const c = await context(p, principal, canonical, req);
  if (c.kind !== "customer" || c.operation !== "confirm") return fail();
  const prior = await readQuoteV3Receipt(p, principal, canonical, req);
  if (!prior) {
    await requireCustomerVisibleQuote(p, req, id(c.quote));
    const rows = (
      await executeSQL(
        p,
        (await req.transactionID)!,
        sql`
      SELECT id FROM service_quote_v3_receipts WHERE quote_id=${c.quote}
      AND record->>'action'='send' LIMIT 2`,
      )
    ).rows;
    if (rows.length !== 1) return fail();
    const row = await p.db.findOne<ServiceQuoteV3Receipt>({
      collection: "service-quote-v3-receipts",
      where: { id: { equals: id(rows[0].id) } },
      req,
    });
    if (!row || relationID(row.quote) !== c.quote || relationID(row.serviceCase) !== c.caseID)
      return fail();
    const r = envelope(row.record);
    if (
      r.action !== "send" ||
      r.principalKind !== "staff" ||
      !equal(r.epoch, hash(p, "quote-v3-receipt-epoch")) ||
      !equal(r.resultDigest, await signature(p, row, req))
    )
      return fail();
  }
  return { caseID: c.caseID, customerID: c.id, prior };
}
export async function writeQuoteV3Receipt(
  p: Payload,
  principal: Principal,
  canonical: string,
  value: unknown,
  req: PayloadRequest,
  intentReason?: string,
) {
  await quoteV3Session(p, req, true);
  const c = await context(p, principal, canonical, req);
  if (
    intentReason !== undefined &&
    (!["withdraw", "stage"].includes(c.operation) ||
      typeof intentReason !== "string" ||
      intentReason.trim() !== intentReason ||
      intentReason !== c.body.reason)
  )
    fail(400);
  const output = result(value, c.operation);
  if (
    output.case !== c.caseID ||
    (c.quote !== undefined && output.quote !== c.quote) ||
    (c.kind === "customer" && output.fingerprint !== c.body.expectedQuoteFingerprint)
  )
    fail(400);
  const row: Omit<Row, "event"> = {
    serviceCase: c.caseID,
    quote: output.quote,
    staff: c.kind === "staff" ? c.id : null,
    customer: c.kind === "customer" ? c.id : null,
    operationKey: c.key,
    ...(intentReason === undefined ? {} : { intentReason }),
    record: {
      protocolDomain: "quote-v3",
      principalKind: c.kind,
      principalID: c.id,
      action: c.operation,
      inputDigest: hash(p, "quote-v3-receipt-input", c.kind, c.id, c.key, canonical),
      epoch: hash(p, "quote-v3-receipt-epoch"),
      result: output,
      resultDigest: "0".repeat(64),
    },
  };
  record(row.record).resultDigest = await signature(p, { ...row, event: output.eventID }, req, {
    code:
      c.operation === "stage"
        ? c.body.stage
        : c.operation === "review"
          ? c.body.decision
          : undefined,
  });
  await insertQuoteV3Evidence(p, req, "receipt", row);
  const evidence = Object.freeze({});
  proofs.set(evidence, { p, req, principal, canonical, output });
  await registerQuoteV3CommitVerification(p, req, evidence);
  return evidence;
}

export function nativeConfirmation(p: Payload, req: PayloadRequest, evidence: object) {
  const proof = proofs.get(requireQuoteV3CommitEvidence(p, req, evidence));
  if (!proof || !("kind" in proof.principal) || !proof.output.fingerprint) return fail(403);
  return { principal: proof.principal, canonical: proof.canonical, output: proof.output };
}

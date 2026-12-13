import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import type { ServiceQuote, ServiceEvent } from "../../../payload-types";
import type { QuoteV3StaffCommand } from "../../lib/quote-v3-types";
import { isAdmin, isManager, relationID } from "../../cms/access";
import { parseQuoteV3Create } from "../../lib/quote-v3-input";
import {
  quoteV3Record,
  quoteV3Shape,
  quoteV3Choice,
  quoteV3Text,
  quoteV3Digest,
  quoteV3Integer,
  quoteV3Literal,
} from "../../lib/quote-v3-contract";
import {
  validateQuoteV3PrivateBundle,
  requiredQuoteV3ReviewSets,
  quoteV3PrivateDigest,
  parseQuoteV3ReviewSets,
} from "../../lib/quote-v3-protocol";
import { normalizeVersionRecord } from "../../lib/catalog-version-storage";
import { versionUsable } from "../../lib/catalog-pricing";
import { quoteV3CostDefinition } from "../../cms/business/quote-v3-private-guards";
import { currentNativeActor, type CrmActor } from "../crm/access";
import { requireAccessTarget } from "../customer/access-auth";
import { executeSQL } from "../db-types";
import { readQuoteV3Stored } from "./quote-v3-storage";
import { quotePartyResolver } from "./quote-v3-parties";
import { requireQuoteV3FinalPrice } from "./quote-v3-resolve";
import { insertQuoteV3Evidence } from "./quote-v3-evidence-storage";
import {
  requireQuoteCatalogScope,
  resolveQuoteCatalogReferencesInTransaction,
  quoteCatalogFail as fail,
  type QuoteCatalogScope,
} from "./quote-v3-catalog";

async function loadQuoteV3ReviewState(
  p: Payload,
  req: PayloadRequest,
  scope: QuoteCatalogScope,
  id: number,
  expectedUpdatedAt: string | undefined,
  phase: "unsubmitted" | "pending" | "approved" | "reviewed" | "history" = "unsubmitted",
) {
  await requireQuoteCatalogScope(p, req, scope);
  const meta = await p.db.findOne<ServiceQuote>({
    collection: "service-quotes",
    where: { id: { equals: id }, serviceCase: { equals: scope.caseID }, lineFormat: { equals: 3 } },
    req,
    select: {
      id: true,
      serviceCase: true,
      lineFormat: true,
      status: true,
      sentAt: true,
      reviewStatus: true,
      updatedAt: true,
      createdBy: true,
      reviewedBy: true,
      reviewedAt: true,
      reviewReason: true,
    },
  });
  if (
    !meta ||
    meta.id !== id ||
    meta.lineFormat !== 3 ||
    relationID(meta.serviceCase) !== scope.caseID
  )
    return fail(404);
  if (expectedUpdatedAt !== undefined && meta.updatedAt !== expectedUpdatedAt) return fail(409);
  if (
    phase !== "history" &&
    (phase === "reviewed"
      ? !["approved", "rejected"].includes(meta.reviewStatus ?? "")
      : meta.status !== "draft" || (meta.reviewStatus ?? "unsubmitted") !== phase)
  )
    return fail(phase === "reviewed" ? 503 : 409);
  const quote = await readQuoteV3Stored(p, req, id);
  const row = (
    await executeSQL(
      p,
      (await req.transactionID)!,
      sql`
    SELECT count(*)::int n,bool_and(team_id=${scope.teamID}) ok,
      CASE WHEN count(*)=${quote.lines.length} AND bool_and(team_id=${scope.teamID})
      THEN quote_v3_evidence_state(${id}) || jsonb_build_object('reviewed',
        EXISTS(SELECT 1 FROM service_quote_v3_review_proofs WHERE quote_id=${id})) END s
    FROM service_quote_catalog_links WHERE quote_id=${id}`,
    )
  ).rows[0];
  if (row.n !== quote.lines.length) return fail();
  if (row.ok !== true) return fail(409);
  const state = quoteV3Record(row.s);
  if (["unsubmitted", "pending"].includes(phase) && state.reviewed === true) return fail();
  const bundle = validateQuoteV3PrivateBundle({ quote, teamID: state.teamID, lines: state.lines });
  const required = requiredQuoteV3ReviewSets(bundle);
  const privateIntentDigest = quoteV3PrivateDigest(bundle);
  const costDigest = createHash("sha256")
    .update(
      JSON.stringify([
        "quote-cost-snapshots-v3",
        bundle.lines.map((line) => [line.lineId, line.cost]),
      ]),
    )
    .digest("hex");
  if (
    privateIntentDigest !== state.privateIntentDigest ||
    costDigest !== state.costDigest ||
    !isDeepStrictEqual(required, state.required)
  )
    return fail();
  return {
    bundle,
    meta,
    required,
    privateIntentDigest,
    costDigest,
    hasProof: state.reviewed === true,
  };
}

async function revalidateStoredQuoteV3(
  p: Payload,
  user: CrmActor,
  req: PayloadRequest,
  scope: QuoteCatalogScope,
  id: number,
  expectedUpdatedAt: string,
  operationKey: string,
  phase: "unsubmitted" | "pending" | "approved" = "unsubmitted",
) {
  const state = await loadQuoteV3ReviewState(p, req, scope, id, expectedUpdatedAt, phase);
  const { quote } = state.bundle;
  // Validation inputs only: no new ID, source copy, template refresh or contract rewrite.
  let intent: ReturnType<typeof parseQuoteV3Create>;
  try {
    intent = parseQuoteV3Create(
      {
        protocol: "quote-v3",
        action: "quote",
        expectedActorID: scope.actorID,
        caseID: scope.caseID,
        expectedCaseRevision: scope.revision,
        operationKey,
        quote: {
          ...Object.fromEntries(
            [
              "title",
              "scope",
              "included",
              "excluded",
              "terms",
              "currency",
              "expiresAt",
              "termsSource",
            ].map((key) => [key, Reflect.get(quote, key)]),
          ),
          lines: quote.lines.map((line, index) => {
            const r = state.bundle.lines[index].reference;
            const collection = line.paymentArrangement.collection;
            return {
              clientLineKey: line.lineId,
              label: line.label,
              quantity: line.quantity,
              productKey: line.productKey,
              actionCode: line.actionCode,
              unit: line.unit,
              priceID: r.priceID,
              capabilityID: r.capabilityID,
              serviceWindow: line.serviceWindow,
              fulfillment: line.fulfillment,
              responsibility: Object.fromEntries(
                Object.entries(r.responsibilitySources).map(([key, source]) => {
                  const party = Reflect.get(line.responsibilitySnapshot, key);
                  return [
                    key,
                    {
                      ...source,
                      duty: party.duty,
                      ...(source.kind === "manual" ? { name: party.name } : {}),
                      ...(key === "huaCommitment" ? { limitations: party.limitations } : {}),
                    },
                  ];
                }),
              ),
              paymentArrangement: {
                ...line.paymentArrangement,
                collection: collection
                  ? {
                      beneficiary: {
                        ...r.collectionBeneficiary,
                        duty: collection.beneficiary.duty,
                      },
                      reason: r.collectionReason,
                      customerNote: collection.customerNote,
                    }
                  : null,
              },
              adjustment: line.adjustment
                ? {
                    unitMinor: line.unitMinor,
                    reason: r.adjustmentReason,
                    customerNote: line.adjustment.customerNote,
                  }
                : null,
              conditionsAcknowledgement: line.conditionsAcknowledgement,
            };
          }),
        },
      },
      new Date().toISOString(),
    );
  } catch {
    return fail(409);
  }
  const references = await resolveQuoteCatalogReferencesInTransaction(p, user, intent, req);
  const parties = await quotePartyResolver(p, req, scope);
  for (const [index, line] of intent.quote.lines.entries()) {
    const current = references.lines[index];
    requireQuoteV3FinalPrice(current.price.priceMode, line);
    const frozen = quote.lines[index];
    const privateLine = state.bundle.lines[index];
    const resolved = await parties(line);
    if (
      Object.entries(current.reference).some(
        ([key, value]) => !isDeepStrictEqual(value, Reflect.get(privateLine.reference, key)),
      ) ||
      !isDeepStrictEqual(
        frozen.priceSnapshot,
        Object.fromEntries(
          Object.keys(frozen.priceSnapshot).map((key) => [
            key,
            key === "scopeRevision"
              ? current.scopeRevision
              : key === "unitMinor"
                ? frozen.unitMinor
                : Reflect.get(current.price, key),
          ]),
        ),
      ) ||
      !isDeepStrictEqual(resolved.snapshot, frozen.responsibilitySnapshot) ||
      !isDeepStrictEqual(resolved.payment, frozen.paymentArrangement)
    )
      return fail(409);
    await quoteV3CostDefinition(p, req, state.bundle, index);
    if (privateLine.cost.completeness === "complete") {
      const row = await p.db.findOne({
        collection: "catalog-cost-versions",
        where: { id: { equals: privateLine.cost.costVersion } },
        req,
      });
      if (!row) return fail();
      const cost = normalizeVersionRecord("cost", row, "read");
      if (
        Object.entries(cost).some(
          ([key, value]) => !isDeepStrictEqual(Reflect.get(row, key), value),
        )
      )
        return fail();
      if (cost.definition.kind !== "cost") return fail();
      if (
        !versionUsable(cost, new Date().toISOString()) ||
        !cost.definition.validFrom ||
        line.serviceWindow.startsAt < cost.definition.validFrom ||
        !cost.definition.validUntil ||
        line.serviceWindow.endsAt >= cost.definition.validUntil
      )
        return fail(409);
    }
  }
  return { quote, updatedAt: state.meta.updatedAt };
}

export async function revalidateQuoteV3Review(...args: Parameters<typeof revalidateStoredQuoteV3>) {
  try {
    return await revalidateStoredQuoteV3(...args);
  } catch (error) {
    const status = error && typeof error === "object" ? Reflect.get(error, "status") : undefined;
    return fail([400, 401, 403, 404, 409, 503].includes(status) ? status : 503);
  }
}

type Decision = Extract<QuoteV3StaffCommand, { action: "review" }>;
const groups = ["responsibility", "priceAdjustment", "collection", "unknownCost"] as const;
const id = quoteV3Integer(2147483647);
const reviewRecord = quoteV3Shape({
  decision: quoteV3Choice(["approved", "rejected"] as const),
  selfReview: (v) => (typeof v === "boolean" ? v : fail()),
  reason: quoteV3Text(2000),
  publicFingerprint: quoteV3Digest,
  privateIntentDigest: quoteV3Digest,
  costDigest: quoteV3Digest,
  required: parseQuoteV3ReviewSets,
  confirmed: parseQuoteV3ReviewSets,
  signature: quoteV3Digest,
});
type ReviewState = Awaited<ReturnType<typeof loadQuoteV3ReviewState>>;
type ReviewRecord = ReturnType<typeof reviewRecord>;
const prepared = new WeakMap<
  object,
  {
    p: Payload;
    req: PayloadRequest;
    scope: QuoteCatalogScope;
    user: CrmActor;
    state: ReviewState;
    record: ReviewRecord;
    operationKey: string;
  }
>();
async function authority(
  p: Payload,
  user: CrmActor,
  req: PayloadRequest,
  scope: QuoteCatalogScope,
  manager = false,
) {
  await requireQuoteCatalogScope(p, req, scope);
  const actor = await currentNativeActor(p, user, req);
  if (actor.id !== scope.actorID || (manager && !isManager(actor))) return fail(403);
  const access = await requireAccessTarget(
    p,
    actor,
    { kind: "service-case", id: scope.caseID },
    req,
  );
  if (access.teamID !== scope.teamID) return fail(409);
  return actor;
}
function confirmations(r: ReviewRecord, status: number) {
  for (const key of groups)
    if (
      r.decision === "approved"
        ? !isDeepStrictEqual(r.required[key], r.confirmed[key])
        : r.confirmed[key].some((line) => !r.required[key].includes(line))
    )
      return fail(status);
}
async function prepareDecision(
  p: Payload,
  user: CrmActor,
  req: PayloadRequest,
  scope: QuoteCatalogScope,
  intent: Decision,
) {
  const actor = await authority(p, user, req, scope, true);
  if (
    intent.expectedActorID !== scope.actorID ||
    intent.caseID !== scope.caseID ||
    intent.expectedCaseRevision !== scope.revision
  )
    return fail(409);
  const state = await loadQuoteV3ReviewState(
    p,
    req,
    scope,
    intent.quote,
    intent.expectedQuoteUpdatedAt,
    "pending",
  );
  const self = id(relationID(state.meta.createdBy)) === actor.id;
  if (self !== intent.selfReview || (self && !isAdmin(actor))) return fail(403);
  if (
    state.meta.reviewedBy != null ||
    state.meta.reviewedAt != null ||
    state.meta.reviewReason != null
  )
    return fail();
  const record = reviewRecord({
    decision: intent.decision,
    selfReview: intent.selfReview,
    reason: intent.reason,
    publicFingerprint: state.bundle.quote.contractFingerprint,
    privateIntentDigest: state.privateIntentDigest,
    costDigest: state.costDigest,
    required: state.required,
    confirmed: intent.confirmations,
    signature: "0".repeat(64),
  });
  confirmations(record, 409);
  if (record.decision === "approved")
    await revalidateStoredQuoteV3(
      p,
      user,
      req,
      scope,
      intent.quote,
      intent.expectedQuoteUpdatedAt,
      intent.operationKey,
      "pending",
    );
  const handle = Object.freeze({});
  prepared.set(handle, { p, req, scope, user, state, record, operationKey: intent.operationKey });
  return { quote: state.bundle.quote, updatedAt: state.meta.updatedAt, handle };
}
function proofSignature(
  p: Payload,
  state: ReviewState,
  e: ServiceEvent,
  reviewer: number,
  r: ReviewRecord,
) {
  const q = state.bundle.quote;
  const d = quoteV3Shape({
    protocol: quoteV3Literal("quote-v3"),
    quote: id,
    quoteRevision: quoteV3Integer(),
    contractFingerprint: quoteV3Digest,
    code: quoteV3Choice(["approved", "rejected"] as const),
  })(e.detail);
  if (
    relationID(e.serviceCase) !== q.serviceCase ||
    e.action !== "review" ||
    relationID(e.actor) !== reviewer ||
    e.customer != null ||
    e.reason !== null ||
    d.quote !== q.id ||
    d.quoteRevision !== q.revision ||
    d.contractFingerprint !== q.contractFingerprint ||
    d.code !== r.decision
  )
    return fail();
  return createHmac("sha256", p.secret)
    .update(
      JSON.stringify([
        "quote-review-v3",
        q.id,
        q.serviceCase,
        q.revision,
        id(relationID(state.meta.createdBy)),
        reviewer,
        e.id,
        e.dedupe,
        e.createdAt,
        e.updatedAt,
        [d.protocol, d.quote, d.quoteRevision, d.contractFingerprint, d.code],
        r.decision,
        r.selfReview,
        r.reason,
        r.publicFingerprint,
        r.privateIntentDigest,
        r.costDigest,
        groups.map((key) => r.required[key]),
        groups.map((key) => r.confirmed[key]),
      ]),
    )
    .digest("hex");
}
async function writeDecision(
  p: Payload,
  req: PayloadRequest,
  handle: unknown,
  reviewEvent: number,
) {
  if (!handle || typeof handle !== "object") return fail();
  const item = prepared.get(handle);
  if (!item || item.p !== p || item.req !== req) return fail();
  const actor = await authority(p, item.user, req, item.scope, true);
  if (item.record.selfReview && !isAdmin(actor)) return fail(403);
  prepared.delete(handle);
  const e = await p.db.findOne<ServiceEvent>({
    collection: "service-events",
    where: { id: { equals: id(reviewEvent) } },
    req,
  });
  if (!e || e.dedupe !== `quote-v3:staff:${actor.id}:${item.operationKey}`) return fail();
  item.record.signature = proofSignature(p, item.state, e, item.scope.actorID, item.record);
  await insertQuoteV3Evidence(p, req, "review", {
    quote: item.state.bundle.quote.id,
    reviewEvent,
    reviewer: actor.id,
    record: item.record,
  });
  await verifyDecision(p, item.user, req, item.scope, item.state.bundle.quote.id, reviewEvent);
}
async function verifyDecision(
  p: Payload,
  user: CrmActor,
  req: PayloadRequest,
  scope: QuoteCatalogScope,
  quote: number,
  reviewEvent?: number,
) {
  await authority(p, user, req, scope);
  const state = await loadQuoteV3ReviewState(p, req, scope, quote, undefined, "reviewed");
  const m = state.meta;
  const reviewer = id(relationID(m.reviewedBy));
  if (!m.reviewedAt || m.reviewReason !== null) return fail();
  const rows = (
    await executeSQL(
      p,
      (await req.transactionID)!,
      sql`
    SELECT p.record,p.review_event_id FROM service_quote_v3_review_proofs p
    JOIN service_events e ON e.id=p.review_event_id
    WHERE p.quote_id=${quote} AND p.reviewer_id=${reviewer}
      AND e.created_at=${m.reviewedAt}::timestamptz AND p.record->>'decision'=${m.reviewStatus} LIMIT 2`,
    )
  ).rows;
  if (rows.length !== 1) return fail();
  if (reviewEvent !== undefined && rows[0].review_event_id !== reviewEvent) return fail();
  const r = reviewRecord(rows[0].record);
  if (
    !isDeepStrictEqual(r, rows[0].record) ||
    r.decision !== m.reviewStatus ||
    r.selfReview !== (reviewer === relationID(m.createdBy)) ||
    r.publicFingerprint !== state.bundle.quote.contractFingerprint ||
    r.privateIntentDigest !== state.privateIntentDigest ||
    r.costDigest !== state.costDigest ||
    !isDeepStrictEqual(r.required, state.required)
  )
    return fail();
  confirmations(r, 503);
  const e = await p.db.findOne<ServiceEvent>({
    collection: "service-events",
    where: { id: { equals: id(rows[0].review_event_id) } },
    req,
  });
  if (
    !e ||
    e.createdAt !== m.reviewedAt ||
    !timingSafeEqual(
      Buffer.from(r.signature, "hex"),
      Buffer.from(proofSignature(p, state, e, reviewer, r), "hex"),
    )
  )
    return fail();
  return { eventID: e.id, reviewer, record: r };
}
async function safeProof<T>(run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    const status = error && typeof error === "object" ? Reflect.get(error, "status") : undefined;
    return fail([400, 401, 403, 404, 409, 503].includes(status) ? status : 503);
  }
}
export function prepareQuoteV3Decision(...args: Parameters<typeof prepareDecision>) {
  return safeProof(() => prepareDecision(...args));
}
export function writeQuoteV3ReviewProof(...args: Parameters<typeof writeDecision>) {
  return safeProof(() => writeDecision(...args));
}
export function verifyQuoteV3ReviewProof(...args: Parameters<typeof verifyDecision>) {
  return safeProof(async () => {
    await verifyDecision(...args);
  });
}
export async function readQuoteV3PrivateMaterial(
  p: Payload,
  user: CrmActor,
  req: PayloadRequest,
  scope: QuoteCatalogScope,
  quote: number,
  pendingAt?: string,
) {
  return safeProof(async () => {
    const reviewer = await authority(p, user, req, scope, true);
    const state = await loadQuoteV3ReviewState(
      p,
      req,
      scope,
      quote,
      pendingAt,
      pendingAt ? "pending" : "history",
    );
    const selfReview = relationID(state.meta.createdBy) === reviewer.id;
    if (pendingAt && selfReview && !isAdmin(reviewer)) return fail(403);
    const status = quoteV3Choice(["unsubmitted", "pending", "approved", "rejected"] as const)(
      state.meta.reviewStatus ?? "unsubmitted",
    );
    const reviewed = status === "approved" || status === "rejected";
    const lifecycle = quoteV3Choice([
      "draft",
      "sent",
      "accepted",
      "superseded",
      "withdrawn",
    ] as const)(state.meta.status);
    if (
      (["sent", "accepted"].includes(lifecycle) || state.meta.sentAt != null) &&
      status !== "approved"
    )
      return fail();
    if (
      !reviewed &&
      (state.hasProof ||
        state.meta.reviewedBy != null ||
        state.meta.reviewedAt != null ||
        state.meta.reviewReason != null)
    )
      return fail();
    return {
      bundle: state.bundle,
      required: state.required,
      selfReview,
      proof: reviewed ? await verifyDecision(p, user, req, scope, quote) : null,
    };
  });
}

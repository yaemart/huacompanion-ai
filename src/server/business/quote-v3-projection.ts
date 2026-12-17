import type { Payload, PayloadRequest, DataFromCollectionSlug, Where } from "payload";
import type {
  ServiceQuote,
  ServiceEvent,
  ServiceCase,
  ServiceQuoteCostSnapshot,
} from "../../../payload-types";
import { isDeepStrictEqual } from "node:util";
import type { CrmActor } from "../crm/access";
import { relationID } from "../../cms/access";
import { publicQuote } from "../../lib/business";
import type { QuoteV3PrivateBundle } from "../../lib/quote-v3-types";
import type { QuoteLineView } from "../../lib/quote-lines";
import { catalogInstant } from "../../lib/catalog-pricing";
import { ContentError } from "../content/service";
import { transactionSession } from "../db-types";
import {
  canRetainQuoteV3Confirmation,
  projectQuoteV3Public,
  quoteV3Choice,
  quoteV3Integer,
  quoteV3Shape,
} from "../../lib/quote-v3-contract";
import { CrmError } from "../../lib/crm";
import { quoteV3Transaction } from "./quote-v3-transaction";
import { quoteCatalogContext } from "./quote-v3-catalog";
import { readQuoteV3PrivateMaterial } from "./quote-v3-revalidate";
import { quoteV3CostDefinition } from "../../cms/business/quote-v3-private-guards";

export function quoteReviewLines(bundle: QuoteV3PrivateBundle) {
  return bundle.lines.map(({ lineId, reference, cost }) => ({
    lineId,
    costMinor: cost.lineCostMinor,
    basis: Object.fromEntries(
      Object.entries(reference.responsibilitySources).map(([role, source]) => [
        role,
        source.basisRef,
      ]),
    ),
    adjustmentReason: reference.adjustmentReason,
    collectionReason: reference.collectionReason,
    beneficiaryBasis: reference.collectionBeneficiary?.basisRef ?? null,
  }));
}

export const publishedQuoteFields = {
  serviceCase: true,
  revision: true,
  lineFormat: true,
  contractSchema: true,
  title: true,
  scope: true,
  included: true,
  excluded: true,
  terms: true,
  currency: true,
  expiresAt: true,
  termsSource: true,
  termsRevision: true,
  lines: true,
  totalMinor: true,
  contractFingerprint: true,
  status: true,
  reviewStatus: true,
  sentAt: true,
  confirmedAt: true,
  confirmedBy: true,
  updatedAt: true,
} as const;

const id = quoteV3Integer(2147483647);
const unavailable = (status = 503): never => {
  throw new ContentError("报价读取暂不可用", status);
};
const status = quoteV3Choice(["draft", "sent", "accepted", "superseded", "withdrawn"] as const);
const time = (value: unknown) => (value == null ? null : catalogInstant(value));

export function projectBusinessQuote(
  q: ServiceQuote,
  caseID: number,
): ReturnType<typeof publicQuote> {
  if (relationID(q.serviceCase) !== caseID || q.status === "draft" || !q.sentAt)
    return unavailable();
  if (q.lineFormat !== 3) return publicQuote(q);
  try {
    catalogInstant(q.updatedAt);
    return {
      ...projectQuoteV3Public(q),
      status: status(q.status),
      sentAt: time(q.sentAt),
      confirmedAt: time(q.confirmedAt),
    };
  } catch {
    return unavailable();
  }
}
export function frozenStaffContract(q: ServiceQuote) {
  return {
    ...projectQuoteV3Public(q),
    status: status(q.status),
    reviewStatus:
      q.reviewStatus == null
        ? null
        : quoteV3Choice(["pending", "approved", "rejected"] as const)(q.reviewStatus),
    sentAt: time(q.sentAt),
    confirmedAt: time(q.confirmedAt),
  };
}
export function projectStaffQuoteV3(q: ServiceQuote, actor: CrmActor) {
  try {
    const contract = frozenStaffContract(q);
    const { reviewStatus } = contract;
    const row: ServiceQuote = {
      ...contract,
      dedupe: q.dedupe,
      createdBy: id(relationID(q.createdBy)),
      createdAt: catalogInstant(q.createdAt),
      updatedAt: catalogInstant(q.updatedAt),
    };
    const lines: QuoteLineView[] = contract.lines;
    return {
      ...row,
      lines,
      review: {
        state: reviewStatus ?? ("unsubmitted" as const),
        needsResubmission: false,
        isAuthor: relationID(q.createdBy) === actor.id,
        canReview: false,
      },
    };
  } catch {
    return unavailable();
  }
}
/** The caller authorizes the case in this live read transaction before querying rows. */
export async function readProjectionRows<C extends "service-quotes" | "service-events">(
  p: Payload,
  collection: C,
  where: Where,
  req?: Partial<PayloadRequest>,
  ids?: number[],
) {
  if (!req?.transactionID || !transactionSession(p, (await req.transactionID)!))
    return unavailable();
  const max = collection === "service-quotes" ? 100 : 1000;
  const result = await p.db.find<DataFromCollectionSlug<C>>({
    collection,
    where,
    limit: max + 1,
    page: 1,
    sort: ids ? "id" : "-createdAt",
    req,
  });
  if (
    result.totalDocs > max ||
    result.docs.length !== result.totalDocs ||
    (ids && (result.docs.length !== ids.length || result.docs.some((q) => !ids.includes(q.id)))) ||
    new Set(result.docs.map((q) => q.id)).size !== result.docs.length
  )
    return unavailable();
  return result.docs;
}
export async function readPublicQuoteLatest(
  p: Payload,
  c: ServiceCase,
  req: Partial<PayloadRequest>,
) {
  if (!c.latestQuote) return null;
  const row = await p.db.findOne<ServiceQuote>({
    collection: "service-quotes",
    where: {
      id: { equals: relationID(c.latestQuote) },
      serviceCase: { equals: c.id },
      status: { not_equals: "draft" },
      sentAt: { exists: true },
    },
    req,
  });
  if (row) {
    if (row.id !== relationID(c.latestQuote)) return unavailable();
    projectBusinessQuote(row, c.id);
  }
  return row?.id ?? null;
}
export async function hasQuoteV3(p: Payload, caseID: number, req?: Partial<PayloadRequest>) {
  return Boolean(
    await p.db.findOne({
      collection: "service-quotes",
      where: { serviceCase: { equals: caseID }, lineFormat: { equals: 3 } },
      select: { id: true },
      req,
    }),
  );
}
export function projectBusinessEvent(e: ServiceEvent, quotes: ServiceQuote[], caseID: number) {
  if (relationID(e.serviceCase) !== caseID) return unavailable();
  const d = e.detail as Record<string, unknown> | null;
  if (
    !e.dedupe.startsWith("quote-v3:") &&
    d?.protocol !== "quote-v3" &&
    !quotes.some((q) => q.lineFormat === 3 && q.id === d?.quote)
  ) {
    const detail = { ...d };
    delete detail.fingerprint;
    return { ...e, detail };
  }
  try {
    const q = quotes.find((q) => q.lineFormat === 3 && q.id === d?.quote);
    const stage = e.action === "stage";
    const codes: Record<string, string[]> = {
      quote: ["saved"],
      "submit-review": ["pending"],
      review: ["approved", "rejected"],
      send: ["sent"],
      withdraw: ["withdrawn"],
      confirm: ["accepted"],
      stage: ["discovery", "quoting", "paused", "cancelled"],
    };
    const confirm = e.action === "confirm";
    const actor = confirm ? null : id(relationID(e.actor));
    const customer = confirm ? id(relationID(e.customer)) : null;
    if (
      !d ||
      d.protocol !== "quote-v3" ||
      typeof d.code !== "string" ||
      !codes[e.action]?.includes(d.code) ||
      (confirm
        ? !canRetainQuoteV3Confirmation(q?.status) ||
          e.actor != null ||
          customer !== relationID(q?.confirmedBy) ||
          e.createdAt !== q?.confirmedAt
        : e.customer != null) ||
      (stage
        ? d.quote !== null || d.quoteRevision !== null || d.contractFingerprint !== null
        : !q ||
          relationID(e.serviceCase) !== relationID(q.serviceCase) ||
          d.quoteRevision !== q.revision ||
          d.contractFingerprint !== q.contractFingerprint)
    )
      return unavailable();
    return {
      id: id(e.id),
      serviceCase: id(relationID(e.serviceCase)),
      action: e.action,
      actor,
      customer: null,
      reason: null,
      createdAt: catalogInstant(e.createdAt),
      updatedAt: catalogInstant(e.updatedAt),
      detail: {
        protocol: "quote-v3",
        quote: stage ? null : q!.id,
        quoteRevision: stage ? null : q!.revision,
        contractFingerprint: stage ? null : q!.contractFingerprint,
        code: d.code,
      },
    };
  } catch {
    return unavailable();
  }
}

export async function readQuoteV3Private(
  p: Payload,
  actor: CrmActor,
  query: unknown,
  review?: { teamID: number; updatedAt: string },
) {
  let parsed = false;
  try {
    const target = quoteV3Shape({
      expectedActorID: id,
      caseID: id,
      expectedCaseRevision: quoteV3Integer(),
      quote: id,
    })(query);
    parsed = true;
    return await quoteV3Transaction(
      p,
      async (req) => {
        const scope = await quoteCatalogContext(p, actor, target, req);
        if (scope.caseID !== target.caseID) return unavailable();
        if (!scope.manager) return unavailable(403);
        if (review && scope.teamID !== review.teamID) return unavailable(409);
        const { bundle, proof, required, selfReview } = await readQuoteV3PrivateMaterial(
          p,
          actor,
          req,
          scope,
          target.quote,
          review?.updatedAt,
        );
        const q = bundle.quote;
        const saved = await p.db.find<ServiceQuoteCostSnapshot>({
          collection: "service-quote-cost-snapshots",
          where: { quote: { equals: q.id } },
          limit: 31,
          req,
        });
        if (saved.totalDocs !== bundle.lines.length || saved.docs.length !== saved.totalDocs)
          return unavailable();
        const costs = [];
        let totalCostMinor: number | null = 0;
        for (const [index, line] of bundle.lines.entries()) {
          const row = saved.docs.find((r) => r.lineId === line.lineId);
          const definition = await quoteV3CostDefinition(p, req, bundle, index);
          if (
            !row ||
            relationID(row.quote) !== q.id ||
            row.costVersion !== line.cost.costVersion ||
            !isDeepStrictEqual(row.snapshot, line.cost) ||
            !isDeepStrictEqual(row.definition, definition)
          )
            return unavailable();
          totalCostMinor =
            line.cost.completeness === "complete" && totalCostMinor !== null
              ? totalCostMinor + line.cost.lineCostMinor
              : null;
          costs.push({ lineId: line.lineId, snapshot: line.cost, definition });
        }
        const thirdParty = q.lines.some((line) => line.paymentArrangement.kind !== "pay-hua");
        return {
          ...(review && {
            checklist: {
              actorID: scope.actorID,
              caseID: scope.caseID,
              teamID: scope.teamID,
              caseRevision: scope.revision,
              quote: q.id,
              updatedAt: review.updatedAt,
              fingerprint: q.contractFingerprint,
              required,
              selfReview,
              lines: quoteReviewLines(bundle),
            },
          }),
          case: scope.caseID,
          quote: q.id,
          quoteRevision: q.revision,
          contractFingerprint: q.contractFingerprint,
          currency: q.currency,
          costs,
          estimate: {
            completeness: totalCostMinor === null ? "unknown" : "complete",
            label: totalCostMinor === null ? "待核对" : "预计成本",
            totalCostMinor,
            totalMarginMinor:
              totalCostMinor === null || thirdParty ? null : q.totalMinor - totalCostMinor,
            ...(totalCostMinor !== null && thirdParty
              ? { marginReason: "包含第三方对价，暂不估算毛利" }
              : {}),
          },
          proof,
        };
      },
      { readOnly: true },
    );
  } catch (error) {
    if (!parsed) return unavailable(400);
    const code = error instanceof CrmError || error instanceof ContentError ? error.status : 503;
    return unavailable([400, 401, 403, 404, 409, 503].includes(code) ? code : 503);
  }
}

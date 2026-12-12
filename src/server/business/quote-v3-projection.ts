import type { Payload, PayloadRequest, DataFromCollectionSlug, Where } from "payload";
import type { ServiceQuote, ServiceEvent, ServiceCase } from "../../../payload-types";
import type { CrmActor } from "../crm/access";
import { relationID } from "../../cms/access";
import { publicQuote } from "../../lib/business";
import type { QuoteLineView } from "../../lib/quote-lines";
import { catalogInstant } from "../../lib/catalog-pricing";
import { ContentError } from "../content/service";
import { transactionSession } from "../db-types";
import { projectQuoteV3Public, quoteV3Choice, quoteV3Integer } from "../../lib/quote-v3-contract";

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
export function projectStaffQuoteV3(q: ServiceQuote, actor: CrmActor) {
  try {
    const contract = projectQuoteV3Public(q);
    const reviewStatus =
      q.reviewStatus == null
        ? null
        : quoteV3Choice(["pending", "approved", "rejected"] as const)(q.reviewStatus);
    const row: ServiceQuote = {
      ...contract,
      dedupe: q.dedupe,
      status: status(q.status),
      createdBy: id(relationID(q.createdBy)),
      createdAt: catalogInstant(q.createdAt),
      updatedAt: catalogInstant(q.updatedAt),
      sentAt: time(q.sentAt),
      confirmedAt: time(q.confirmedAt),
      reviewStatus,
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
      stage: ["discovery", "quoting", "paused", "cancelled"],
    };
    const actor = id(relationID(e.actor));
    if (
      !d ||
      d.protocol !== "quote-v3" ||
      typeof d.code !== "string" ||
      !codes[e.action]?.includes(d.code) ||
      e.customer != null ||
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
  _p: Payload,
  _actor: CrmActor,
  _query: unknown,
): Promise<never> {
  return unavailable();
}

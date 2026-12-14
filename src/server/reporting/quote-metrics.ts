import type { Payload, PayloadRequest, Where } from "payload";
import type { ServiceEvent, ServiceQuote, ServiceQuoteV3Receipt } from "../../../payload-types";
import type { QuoteMetric } from "../../lib/reporting";
import { relationID } from "../../cms/access";
import { projectBusinessQuote } from "../business/quote-v3-projection";
import { verifyQuoteV3ReportingEvent } from "../business/quote-v3-receipts";
import { ContentError } from "../content/error";

const unavailable = (): never => {
  throw new ContentError("报价历史暂不可核实", 503);
};
const publishedFields = {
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

async function publishedMetrics(
  p: Payload,
  req: Partial<PayloadRequest>,
  quotes: ServiceQuote[],
  byCase: Map<number, number>,
) {
  const receipts = await p.db.find<ServiceQuoteV3Receipt>({
    collection: "service-quote-v3-receipts",
    req,
    limit: quotes.length * 2 + 1,
    where: {
      and: [
        { quote: { in: quotes.map((q) => q.id) } },
        { "event.action": { in: ["send", "confirm"] } },
      ],
    },
  });
  if (receipts.totalDocs > quotes.length * 2 || receipts.docs.length !== receipts.totalDocs)
    unavailable();
  const ids = receipts.docs.map((r) => relationID(r.event));
  const events = ids.length
    ? await p.db.find<ServiceEvent>({
        collection: "service-events",
        req,
        limit: ids.length,
        where: { id: { in: ids } },
      })
    : null;
  if (events && events.docs.length !== ids.length) unavailable();
  const byEvent = new Map(events?.docs.map((e) => [e.id, e]));
  const byQuote = Map.groupBy(receipts.docs, (row) => relationID(row.quote));
  return quotes.map((q) => {
    const caseID = relationID(q.serviceCase);
    if (typeof caseID !== "number") return unavailable();
    const inquiry = byCase.get(caseID);
    if (!inquiry) return unavailable();
    try {
      const history = projectBusinessQuote(q, caseID);
      if (typeof history.sentAt !== "string" || q.reviewStatus !== "approved") return unavailable();
      const seen = new Set<string>();
      for (const receipt of byQuote.get(q.id) ?? []) {
        const eventID = relationID(receipt.event);
        const event = typeof eventID === "number" && byEvent.get(eventID);
        if (!event) return unavailable();
        const action = verifyQuoteV3ReportingEvent(p, q, event, receipt);
        if (seen.has(action)) return unavailable();
        seen.add(action);
      }
      if (
        !seen.has("send") ||
        seen.has("confirm") !== Boolean(q.confirmedAt) ||
        seen.has("confirm") !== Boolean(q.confirmedBy) ||
        (q.status === "accepted" && !seen.has("confirm"))
      )
        return unavailable();
      return { inquiry, sentAt: history.sentAt, confirmedAt: q.confirmedAt ?? null };
    } catch {
      return unavailable();
    }
  });
}

/** Called with the cases of the authorized, filtered inquiries in the same read snapshot. */
export async function quoteV3ReportingMetrics(
  p: Payload,
  req: Partial<PayloadRequest>,
  byCase: Map<number, number>,
  availableRows: number,
) {
  const result: QuoteMetric[] = [];
  const caseIDs = [...byCase.keys()];
  for (let offset = 0; offset < caseIDs.length; offset += 500) {
    const where: Where = {
      and: [
        { serviceCase: { in: caseIDs.slice(offset, offset + 500) } },
        { lineFormat: { equals: 3 } },
        { status: { not_equals: "draft" } },
        { sentAt: { exists: true } },
      ],
    };
    for (let page = 1; ; page++) {
      const rows = await p.db.find<ServiceQuote>({
        collection: "service-quotes",
        req,
        where,
        page,
        limit: 32,
        sort: "id",
        select: publishedFields,
      });
      if (result.length + rows.docs.length > availableRows)
        throw new ContentError("记录超过十万条，请缩小日期范围", 413);
      if (rows.docs.length) result.push(...(await publishedMetrics(p, req, rows.docs, byCase)));
      if (!rows.hasNextPage) break;
    }
  }
  return result;
}

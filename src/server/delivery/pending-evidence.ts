import type { Payload, PayloadRequest, Where, DataFromCollectionSlug } from "payload";
import { sql } from "@payloadcms/db-postgres";
import type { ServiceCase, ServiceQuote } from "../../../payload-types";
import { classifyItemization, type ItemizationState } from "../../lib/delivery-contract";
import { verifyQuoteV3ReportingEvent } from "../business/quote-v3-receipts";
import { publishedQuoteFields } from "../business/quote-v3-projection";
import { executeSQL } from "../db-types";
import { verifyDeliveryReceiptSignature } from "./transaction";

type SourceCollection = "service-quotes" | "service-events" | "service-quote-v3-receipts";
type Case = Pick<ServiceCase, "id" | "title" | "revision" | "acceptedQuote">;
export type DeliveryState = ItemizationState | "unconfirmed" | "legacy-review";

async function readRows<C extends SourceCollection>(
  p: Payload,
  req: PayloadRequest,
  collection: C,
  where: Where,
) {
  const rows: DataFromCollectionSlug<C>[] = [];
  for (let page = 1; ; page++) {
    const result = await p.db.find<DataFromCollectionSlug<C>>({
      collection,
      where,
      req,
      sort: "id",
      limit: 64,
      page,
      ...(collection === "service-quotes" && { select: publishedQuoteFields }),
    });
    rows.push(...result.docs);
    if (!result.hasNextPage) return rows;
  }
}

// All IDs originate in the already-authorized case page. Include items without bindings so a
// partial batch cannot disappear inside an inner join.
async function originalBindings(p: Payload, req: PayloadRequest, ids: number[]) {
  const session = await req.transactionID!;
  const cases = sql.join(
    ids.map((id) => sql`${id}`),
    sql`,`,
  );
  const batches = (
    await executeSQL(
      p,
      session,
      sql`
    SELECT b.id,b.service_case_id AS "caseID",b.quote_id AS "quoteID",b.quote_revision AS "quoteRevision",
      b.contract_fingerprint AS "contractFingerprint",b.confirmation_event_id AS "confirmationEventID",
      e.id AS "eventID",e.staff_id AS "actorID",r.operation_key AS "operationKey",r.input_digest AS "inputDigest",r.signature
    FROM delivery_batches b
    LEFT JOIN delivery_events e ON e.batch_id=b.id AND e.service_case_id=b.service_case_id AND e.action='itemize'
    LEFT JOIN delivery_receipts r ON r.event_id=e.id AND r.staff_id=e.staff_id AND r.batch_id=b.id AND r.service_case_id=b.service_case_id
    WHERE b.service_case_id IN (${cases})`,
    )
  ).rows;
  const rows = (
    await executeSQL(
      p,
      session,
      sql`
    SELECT coalesce(d.service_case_id,i.service_case_id) AS "caseID", d.item_id AS "itemID", d.batch_id AS "batchID",
      d.quote_id AS "quoteID",d.quote_revision AS "quoteRevision",d.contract_fingerprint AS "contractFingerprint",
      d.line_id AS "lineId", i.quantity,i.unit
    FROM (SELECT * FROM delivery_items WHERE amendment_action_id IS NULL AND service_case_id IN (${cases})) i
    FULL JOIN (SELECT * FROM delivery_bindings WHERE service_case_id IN (${cases})) d
      ON d.item_id=i.id AND d.batch_id=i.batch_id AND d.service_case_id=i.service_case_id
      AND d.quote_id=i.quote_id AND d.line_id=i.line_id`,
    )
  ).rows;
  return {
    batches: Map.groupBy(batches, (b) => b.caseID),
    rows: Map.groupBy(rows, (r) => r.caseID),
  };
}

export async function deliveryPageStates(p: Payload, req: PayloadRequest, cases: Case[]) {
  return (await deliveryEvidence(p, req, cases)).states;
}

// This material stays inside the service. Only the whitelisted states above reach GET.
export async function deliveryEvidence(p: Payload, req: PayloadRequest, cases: Case[]) {
  const unverifiable = new Set<number>();
  function badProof(caseID: number) {
    unverifiable.add(caseID);
    return "needs-review" as const;
  }
  const legacy = new Map<number, ServiceQuote>();
  const sources = new Map<
    number,
    {
      quote: ServiceQuote;
      confirmationEventID: number;
      existing: { batchID: number; eventID: number } | null;
    }
  >();
  const ids = cases.map((c) => c.id);
  // A damaged case pointer must never add a candidate to the actual owner's quote set.
  const quotes = await readRows(p, req, "service-quotes", {
    and: [{ serviceCase: { in: ids } }, { status: { equals: "accepted" } }],
  });
  const byCase = Map.groupBy(quotes, (q) => q.serviceCase);
  const v3 = quotes.filter((q) => q.lineFormat === 3).map((q) => q.id);
  const proofs = v3.length
    ? await readRows(p, req, "service-quote-v3-receipts", {
        and: [
          { serviceCase: { in: ids } },
          { quote: { in: v3 } },
          { "event.action": { equals: "confirm" } },
        ],
      })
    : [];
  const byQuote = Map.groupBy(proofs, (r) => r.quote);
  const events = proofs.length
    ? await readRows(p, req, "service-events", {
        and: [{ serviceCase: { in: ids } }, { id: { in: proofs.map((r) => r.event) } }],
      })
    : [];
  const byEvent = new Map(events.map((e) => [e.id, e]));
  const bindings = await originalBindings(p, req, ids);

  function stateFor(c: Case, candidates: ServiceQuote[]): DeliveryState {
    const batches = bindings.batches.get(c.id) ?? [];
    const rows = bindings.rows.get(c.id) ?? [];
    if (!c.acceptedQuote && !candidates.length && !batches.length && !rows.length)
      return "unconfirmed";
    const q = candidates[0];
    if (
      candidates.length !== 1 ||
      q.id !== c.acceptedQuote ||
      q.status !== "accepted" ||
      batches.length > 1
    )
      return "needs-review";
    if (q.lineFormat !== 3) {
      const valid =
        (q.lineFormat == null || q.lineFormat === 1 || q.lineFormat === 2) &&
        !batches.length &&
        !rows.length;
      if (valid) legacy.set(c.id, q);
      return valid ? "legacy-review" : "needs-review";
    }
    const receipts = byQuote.get(q.id) ?? [];
    const event = byEvent.get(Number(receipts[0]?.event));
    if (receipts.length !== 1 || !event) return badProof(c.id);
    // Data inconsistencies affect this case only. Storage and authentication errors propagate.
    try {
      if (verifyQuoteV3ReportingEvent(p, q, event, receipts[0]) !== "confirm")
        return badProof(c.id);
    } catch {
      return badProof(c.id);
    }
    const origin = {
      caseID: c.id,
      quoteID: q.id,
      quoteRevision: q.revision,
      contractFingerprint: q.contractFingerprint,
    };
    let batch = null;
    if (batches.length) {
      const b = batches[0];
      const { actorID, operationKey, inputDigest, signature, eventID, ...original } = b;
      if (
        !verifyDeliveryReceiptSignature(
          p,
          { caseID: c.id, actorKind: "staff", actorID, operationKey, inputDigest },
          { batchID: b.id, eventID },
          signature,
        )
      )
        return badProof(c.id);
      batch = original;
    }
    const state = classifyItemization(
      {
        caseID: c.id,
        acceptedQuoteID: c.acceptedQuote,
        quote: q,
        confirmation: { ...origin, action: "confirm", eventID: event.id },
      },
      { batch, rows },
    );
    if (state !== "needs-review") {
      sources.set(c.id, {
        quote: q,
        confirmationEventID: event.id,
        existing: batch ? { batchID: Number(batch.id), eventID: Number(batches[0].eventID) } : null,
      });
    }
    return state;
  }
  const states = cases.map((c) => ({
    caseID: c.id,
    title: c.title,
    caseRevision: c.revision,
    state: stateFor(c, byCase.get(c.id) ?? []),
  }));
  return { states, sources, unverifiable, legacy };
}

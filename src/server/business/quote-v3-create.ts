import { attachPaymentPlan } from "../finance/terms";
import type { Payload, PayloadRequest } from "payload";
import { sql } from "@payloadcms/db-postgres";
import type { ServiceQuote } from "../../../payload-types";
import type { QuoteV3CreateIntent } from "../../lib/quote-v3-types";
import { quoteContractFingerprintV3, quoteV3Integer } from "../../lib/quote-v3-contract";
import { quoteV3StaffBodyLimit } from "../../lib/quote-v3-protocol";
import { relationID } from "../../cms/access";
import type { CrmActor } from "../crm/access";
import { executeSQL } from "../db-types";
import { resolveQuoteCatalogInTransaction, quoteCatalogFail as fail } from "./quote-v3-catalog";
import {
  insertQuoteV3Stored,
  insertQuoteV3CatalogLinks,
  reserveQuoteV3ID,
} from "./quote-v3-storage";
import { insertQuoteV3Costs } from "./quote-v3-cost-storage";
import { writeQuoteV3Receipt } from "./quote-v3-receipts";

export async function createQuoteV3(
  p: Payload,
  user: CrmActor,
  intent: QuoteV3CreateIntent,
  req: PayloadRequest,
  expandedLimitStatus: 409 | 413 = 413,
) {
  const { paymentPlan, ...base } = intent;
  const resolved = await resolveQuoteCatalogInTransaction(p, user, base, req);
  // Templates, per-line public snapshots and private references are now fully materialized.
  if (Buffer.byteLength(JSON.stringify(resolved), "utf8") > quoteV3StaffBodyLimit)
    return fail(expandedLimitStatus);
  const c = await p.findByID({ collection: "service-cases", id: intent.caseID, depth: 0, req });
  if (!["received", "discovery", "quoting", "awaiting-confirmation", "accepted"].includes(c.stage))
    return fail(409);
  let source: Pick<ServiceQuote, "id" | "serviceCase" | "updatedAt" | "aiTask"> | null = null;
  if (intent.source) {
    source = await p.db.findOne({
      collection: "service-quotes",
      where: { id: { equals: intent.source.baseQuoteID } },
      select: { id: true, serviceCase: true, updatedAt: true, aiTask: true },
      req,
    });
    if (!source || relationID(source.serviceCase) !== c.id) return fail(404);
    if (source.updatedAt !== intent.source.sourceUpdatedAt) return fail(409);
  }
  const stats = (
    await executeSQL(
      p,
      (await req.transactionID)!,
      sql`
      SELECT count(*)::int n,coalesce(max(revision),0) version
      FROM service_quotes WHERE service_case_id=${c.id}`,
    )
  ).rows[0];
  const revision = Number(stats.version) + 1;
  if (
    Number(stats.n) >= 100 ||
    !Number.isSafeInteger(revision) ||
    !Number.isSafeInteger(c.revision + 1)
  )
    return fail(409);
  const id = await reserveQuoteV3ID(p, req);
  const root = { ...resolved.quote, id, revision };
  const dedupe = `quote-v3:staff:${intent.expectedActorID}:${intent.operationKey}`;
  const quote = await insertQuoteV3Stored(
    p,
    req,
    { ...root, contractFingerprint: quoteContractFingerprintV3(root) },
    {
      createdBy: intent.expectedActorID,
      dedupe,
      aiTask: relationID(source?.aiTask) ?? undefined,
    },
  );
  const bundle = { quote, teamID: resolved.teamID, lines: resolved.lines };
  await insertQuoteV3CatalogLinks(p, req, bundle);
  await insertQuoteV3Costs(p, req, bundle);
  await attachPaymentPlan(p, req, quote, base.quote.lines, paymentPlan);
  await p.db.updateOne({
    collection: "service-cases",
    id: c.id,
    data: { revision: c.revision + 1, updatedAt: new Date().toISOString() },
    req,
  });
  const event = await p.db.create({
    collection: "service-events",
    req,
    data: {
      serviceCase: c.id,
      dedupe,
      action: "quote",
      actor: intent.expectedActorID,
      reason: null,
      detail: {
        protocol: "quote-v3",
        quote: quote.id,
        quoteRevision: quote.revision,
        contractFingerprint: quote.contractFingerprint,
        code: "saved",
      },
    },
  });
  const result = {
    case: c.id,
    quote: quote.id,
    quoteRevision: quote.revision,
    eventID: quoteV3Integer(2147483647)(event.id),
  };
  await writeQuoteV3Receipt(p, user, JSON.stringify(intent), result, req);
  return result;
}

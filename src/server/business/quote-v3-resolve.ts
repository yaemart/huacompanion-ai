import { createHash, randomUUID } from "node:crypto";
import type { Payload, PayloadRequest } from "payload";
import { parseQuoteV3Create } from "../../lib/quote-v3-input";
import type {
  QuoteV3Stored,
  QuoteV3PrivateBundle,
  QuoteV3CreateIntent,
} from "../../lib/quote-v3-types";
import { validateQuoteV3FrozenLine } from "../../lib/quote-v3-contract";
import { quoteTemplates } from "../../lib/quote-templates";
import { transactionSession } from "../db-types";
import type { CrmActor } from "../crm/access";
import { quoteV3Session } from "./quote-v3-transaction";
import {
  quoteCatalogContext,
  quoteCatalogFail as fail,
  resolveQuoteCatalogReferencesInTransaction,
} from "./quote-v3-catalog";
import { quotePartyResolver } from "./quote-v3-parties";
import { resolveQuoteCost } from "./quote-v3-cost";

export function requireQuoteV3FinalPrice(
  priceMode: string,
  line: QuoteV3CreateIntent["quote"]["lines"][number],
) {
  if (priceMode === "from" && (!line.adjustment || !line.conditionsAcknowledgement))
    return fail(409);
}

export async function resolveQuoteCatalogInTransaction(
  p: Payload,
  user: CrmActor,
  input: unknown,
  req: PayloadRequest,
  // Only the delivery service supplies a verified original contract or signed proposal here.
  signedTerms?: QuoteV3Stored,
) {
  await quoteV3Session(p, req, true);
  let intent: ReturnType<typeof parseQuoteV3Create>;
  try {
    intent = parseQuoteV3Create(input, new Date().toISOString());
  } catch {
    return fail(400);
  }
  const references = await resolveQuoteCatalogReferencesInTransaction(p, user, intent, req);
  const scope = await quoteCatalogContext(p, user, intent, req, true);
  const inherited =
    signedTerms?.serviceCase === scope.caseID &&
    (["included", "excluded", "terms"] as const).every(
      (key) => intent.quote[key] === signedTerms[key],
    );
  const source = inherited ? signedTerms.termsSource : intent.quote.termsSource;
  if (!inherited && source.kind === "template") {
    await transactionSession(p, (await req.transactionID)!).db.execute(
      "SELECT pg_advisory_xact_lock_shared(726286)",
    );
    const settings = await p.findGlobal({ slug: "quote-template-settings", req });
    const template = quoteTemplates(settings.templates).find(
      (t) => t.enabled && t.category === source.templateKey,
    );
    if (
      !template ||
      settings.updatedAt !== source.sourceUpdatedAt ||
      (["included", "excluded", "terms"] as const).some(
        (key) => intent.quote[key] !== template[key],
      )
    )
      return fail(409);
  }
  const parties = await quotePartyResolver(p, req, scope);
  const publicLines: QuoteV3Stored["lines"] = [];
  const lines: QuoteV3PrivateBundle["lines"] = [];
  let totalMinor = 0;
  let knownCostMinor = 0;
  for (const [index, line] of intent.quote.lines.entries()) {
    const { price, reference, scopeRevision } = references.lines[index];
    requireQuoteV3FinalPrice(price.priceMode, line);
    const baseMinor = price.baseMinor;
    if (
      baseMinor === null ||
      !Number.isSafeInteger(baseMinor) ||
      baseMinor < 0 ||
      baseMinor > 100000000
    )
      return fail();
    const unitMinor = line.adjustment?.unitMinor ?? baseMinor;
    totalMinor += unitMinor * line.quantity;
    if (!Number.isSafeInteger(totalMinor) || totalMinor > 1000000000) return fail(409);
    const resolved = await parties(line);
    const cost = await resolveQuoteCost(p, req, scope, line, intent.quote.currency, scopeRevision);
    if (cost.completeness === "complete") knownCostMinor += cost.lineCostMinor;
    if (!Number.isSafeInteger(knownCostMinor) || knownCostMinor > 1000000000) return fail(409);
    const lineId = randomUUID();
    const publicLine = {
      lineId,
      label: line.label,
      quantity: line.quantity,
      unitMinor,
      productKey: line.productKey,
      actionCode: line.actionCode,
      unit: line.unit,
      serviceWindow: { ...line.serviceWindow },
      fulfillment: line.fulfillment,
      priceSnapshot: {
        version: price.version,
        baseMinor,
        unitMinor,
        currency: price.currency,
        unit: price.unit,
        priceMode: price.priceMode,
        priceConditions: price.priceConditions,
        taxNote: price.taxNote,
        validFrom: price.validFrom,
        validUntil: price.validUntil,
        scopeRevision,
        scopeSnapshot: structuredClone(price.scopeSnapshot),
      },
      responsibilitySnapshot: resolved.snapshot,
      paymentArrangement: resolved.payment,
      adjustment: line.adjustment
        ? { baseMinor, unitMinor, customerNote: line.adjustment.customerNote }
        : null,
      conditionsAcknowledgement: line.conditionsAcknowledgement,
    };
    try {
      publicLines.push(validateQuoteV3FrozenLine(publicLine));
    } catch {
      return fail();
    }
    lines.push({
      lineId,
      reference: {
        ...reference,
        responsibilitySources: resolved.sources,
        adjustmentReason: line.adjustment?.reason ?? null,
        collectionReason: line.paymentArrangement.collection?.reason ?? null,
        collectionBeneficiary: line.paymentArrangement.collection
          ? {
              kind: "provider",
              id: line.paymentArrangement.collection.beneficiary.id,
              basisRef: line.paymentArrangement.collection.beneficiary.basisRef,
            }
          : null,
      },
      cost,
    });
  }
  const q = intent.quote;
  const quote: Omit<QuoteV3Stored, "id" | "revision" | "contractFingerprint"> = {
    serviceCase: scope.caseID,
    lineFormat: 3,
    contractSchema: 3,
    title: q.title,
    scope: q.scope,
    included: q.included,
    excluded: q.excluded,
    terms: q.terms,
    currency: q.currency,
    expiresAt: q.expiresAt,
    termsSource: { ...source },
    termsRevision: createHash("sha256").update(q.terms).digest("hex"),
    totalMinor,
    lines: publicLines,
  };
  return { caseRevision: scope.revision, teamID: scope.teamID, quote, lines };
}

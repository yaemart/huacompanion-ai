import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import type { ServiceQuote } from "../../../payload-types";
import { relationID } from "../../cms/access";
import { parseQuoteV3Create } from "../../lib/quote-v3-input";
import { quoteV3Record } from "../../lib/quote-v3-contract";
import {
  validateQuoteV3PrivateBundle,
  requiredQuoteV3ReviewSets,
  quoteV3PrivateDigest,
} from "../../lib/quote-v3-protocol";
import { normalizeVersionRecord } from "../../lib/catalog-version-storage";
import { versionUsable } from "../../lib/catalog-pricing";
import { quoteV3CostDefinition } from "../../cms/business/quote-v3-private-guards";
import type { CrmActor } from "../crm/access";
import { executeSQL } from "../db-types";
import { readQuoteV3Stored } from "./quote-v3-storage";
import { quotePartyResolver } from "./quote-v3-parties";
import { requireQuoteV3FinalPrice } from "./quote-v3-resolve";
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
  expectedUpdatedAt: string,
) {
  await requireQuoteCatalogScope(p, req, scope);
  const meta = await p.db.findOne<ServiceQuote>({
    collection: "service-quotes",
    where: { id: { equals: id } },
    req,
    select: {
      id: true,
      serviceCase: true,
      lineFormat: true,
      status: true,
      reviewStatus: true,
      updatedAt: true,
    },
  });
  if (!meta || meta.lineFormat !== 3 || relationID(meta.serviceCase) !== scope.caseID)
    return fail(404);
  if (expectedUpdatedAt !== undefined && meta.updatedAt !== expectedUpdatedAt) return fail(409);
  if (meta.status !== "draft" || (meta.reviewStatus ?? "unsubmitted") !== "unsubmitted")
    return fail(409);
  const quote = await readQuoteV3Stored(p, req, id);
  const row = (
    await executeSQL(
      p,
      (await req.transactionID)!,
      sql`
    SELECT count(*)::int n,bool_and(team_id=${scope.teamID}) ok,
      CASE WHEN count(*)=${quote.lines.length} AND bool_and(team_id=${scope.teamID})
      THEN quote_v3_evidence_state(${id}) END s
    FROM service_quote_catalog_links WHERE quote_id=${id}`,
    )
  ).rows[0];
  if (row.n !== quote.lines.length) return fail();
  if (row.ok !== true) return fail(409);
  const state = quoteV3Record(row.s);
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
  return { bundle, meta, required, privateIntentDigest, costDigest };
}

async function revalidateStoredQuoteV3(
  p: Payload,
  user: CrmActor,
  req: PayloadRequest,
  scope: QuoteCatalogScope,
  id: number,
  expectedUpdatedAt: string,
  operationKey: string,
) {
  const state = await loadQuoteV3ReviewState(p, req, scope, id, expectedUpdatedAt);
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

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { APIError, type Payload, type PayloadRequest } from "payload";
import { normalizeVersionRecord } from "../../lib/catalog-version-storage";
import { estimateCatalogCost } from "../../lib/catalog-pricing";
import type { QuoteV3PrivateBundle } from "../../lib/quote-v3-types";

export async function quoteV3CostDefinition(
  p: Payload,
  req: PayloadRequest,
  bundle: QuoteV3PrivateBundle,
  index: number,
) {
  const { cost: c, reference: r } = bundle.lines[index];
  const link = await p.db.findOne({
    collection: "service-quote-catalog-links",
    where: {
      and: [
        { quote: { equals: bundle.quote.id } },
        { lineId: { equals: bundle.lines[index].lineId } },
      ],
    },
    req,
  });
  if (
    !link ||
    Reflect.get(link, "quote") !== bundle.quote.id ||
    Reflect.get(link, "lineId") !== bundle.lines[index].lineId ||
    Reflect.get(link, "price") !== r.priceID ||
    Reflect.get(link, "capability") !== r.capabilityID ||
    Reflect.get(link, "staff") !== (r.subjectType === "staff" ? r.subjectID : null) ||
    Reflect.get(link, "provider") !== (r.subjectType === "provider" ? r.subjectID : null) ||
    Reflect.get(link, "team") !== bundle.teamID ||
    !isDeepStrictEqual(Reflect.get(link, "definition"), r)
  )
    throw new APIError("成本私有引用不一致", 503);
  if (c.completeness === "unknown") return null;
  const row = await p.db.findOne({
    collection: "catalog-cost-versions",
    where: { id: { equals: c.costVersion } },
    req,
  });
  if (!row || Reflect.get(row, "id") !== c.costVersion) throw new APIError("成本原版本缺失", 503);
  const d = normalizeVersionRecord("cost", row, "read").definition;
  if (d.kind !== "cost") throw new APIError("成本原定义无效", 503);
  const line = bundle.quote.lines[index];
  const digest = createHash("sha256")
    .update(JSON.stringify(["quote-cost-definition-v3", d]))
    .digest("hex");
  const estimate = estimateCatalogCost({
    currency: d.currency,
    labor: d.labor,
    expenses: d.expenses,
  });
  if (
    d.teamID !== bundle.teamID ||
    d.productKey !== line.productKey ||
    d.actionCode !== line.actionCode ||
    d.currency !== c.currency ||
    d.unit !== c.unit ||
    d.scopeRevision !== c.scopeRevision ||
    d.fulfillment !== line.fulfillment ||
    d.subjectType !== r.subjectType ||
    d.subjectID !== r.subjectID ||
    d.capabilityID !== r.capabilityID ||
    d.scenarioKey !== c.scenarioKey ||
    digest !== c.definitionDigest ||
    estimate.totalMinor === null ||
    estimate.totalMinor !== c.unitCostMinor
  )
    throw new APIError("成本来源或金额不一致", 503);
  return d;
}

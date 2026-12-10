import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Payload, PayloadRequest } from "payload";
import { normalizeVersionRecord } from "../../lib/catalog-version-storage";
import { versionUsable, estimateCatalogCost } from "../../lib/catalog-pricing";
import type {
  QuoteV3Currency,
  QuoteV3LineIntent,
  QuoteV3PrivateBundle,
} from "../../lib/quote-v3-types";
import {
  quoteCatalogFail as fail,
  requireQuoteCatalogScope,
  type QuoteCatalogScope,
} from "./quote-v3-catalog";

export async function resolveQuoteCost(
  p: Payload,
  req: PayloadRequest,
  scope: QuoteCatalogScope,
  line: QuoteV3LineIntent,
  currency: QuoteV3Currency,
  scopeRevision: string,
): Promise<QuoteV3PrivateBundle["lines"][number]["cost"]> {
  await requireQuoteCatalogScope(p, req, scope);
  if (!scope.manager && Object.hasOwn(line, "costVersionID")) return fail(403);
  const common = { currency, unit: line.unit, scopeRevision };
  if (line.costVersionID == null)
    return {
      ...common,
      completeness: "unknown",
      costVersion: null,
      definitionDigest: null,
      scenarioKey: null,
      unitCostMinor: null,
      lineCostMinor: null,
      missing: ["not-selected"],
    };
  const row = (
    await p.find({
      collection: "catalog-cost-versions",
      req,
      depth: 0,
      limit: 1,
      where: { and: [{ id: { equals: line.costVersionID } }, { team: { equals: scope.teamID } }] },
    })
  ).docs[0];
  if (!row) return fail(409);
  let stored: ReturnType<typeof normalizeVersionRecord>;
  try {
    stored = normalizeVersionRecord("cost", row as unknown as Record<string, unknown>, "read");
    if (
      Object.entries(stored).some(
        ([key, value]) => !isDeepStrictEqual(Reflect.get(row, key), value),
      )
    )
      return fail();
  } catch {
    return fail();
  }
  const d = stored.definition;
  if (d.kind !== "cost") return fail();
  if (
    !versionUsable(stored, new Date().toISOString()) ||
    d.teamID !== scope.teamID ||
    d.productKey !== line.productKey ||
    d.actionCode !== line.actionCode ||
    d.currency !== currency ||
    d.unit !== line.unit ||
    d.scopeRevision !== scopeRevision ||
    d.fulfillment !== line.fulfillment ||
    d.subjectType !== line.responsibility.execution.kind ||
    d.subjectID !== line.responsibility.execution.id ||
    d.capabilityID !== line.capabilityID ||
    !d.validFrom ||
    line.serviceWindow.startsAt < d.validFrom ||
    !d.validUntil ||
    line.serviceWindow.endsAt >= d.validUntil
  )
    return fail(409);
  const estimate = estimateCatalogCost({
    currency: d.currency,
    labor: d.labor,
    expenses: d.expenses,
  });
  if (estimate.totalMinor === null) return fail(409);
  const amount = estimate.totalMinor * line.quantity;
  if (!Number.isSafeInteger(amount) || amount > 1000000000) return fail(409);
  return {
    ...common,
    completeness: "complete",
    costVersion: row.id,
    definitionDigest: createHash("sha256")
      .update(JSON.stringify(["quote-cost-definition-v3", d]))
      .digest("hex"),
    scenarioKey: d.scenarioKey!,
    unitCostMinor: estimate.totalMinor,
    lineCostMinor: amount,
    missing: [],
  };
}

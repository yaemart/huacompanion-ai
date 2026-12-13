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
  quoteOptionsContext,
  quoteCatalogCandidates,
  type QuoteCatalogScope,
} from "./quote-v3-catalog";

import type { CrmActor } from "../crm/access";
import { quoteV3Choice, quoteV3Integer, quoteV3Record } from "../../lib/quote-v3-contract";
import { quoteV3Transaction } from "./quote-v3-transaction";

type CostLine = Pick<
  QuoteV3LineIntent,
  | "quantity"
  | "unit"
  | "productKey"
  | "actionCode"
  | "fulfillment"
  | "costVersionID"
  | "capabilityID"
  | "serviceWindow"
> & {
  responsibility: {
    execution: Pick<QuoteV3LineIntent["responsibility"]["execution"], "kind" | "id">;
  };
};

export async function resolveQuoteCost(
  p: Payload,
  req: PayloadRequest,
  scope: QuoteCatalogScope,
  line: CostLine,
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

/** The execution subject and team are derived from the authorized case and exact capability. */
export async function quoteCatalogCostOptions(
  p: Payload,
  user: CrmActor,
  input: unknown,
  expectedTeam?: number,
  original?: { price: number; subject: string | null },
) {
  return quoteV3Transaction(
    p,
    async (req) => {
      const { capabilityID: rawID, fulfillment: rawMode, ...common } = quoteV3Record(input);
      const { scope, query } = await quoteOptionsContext(p, req, user, common);
      if (!scope.manager) return fail(403);
      if (expectedTeam !== undefined && expectedTeam !== scope.teamID) return fail(409);
      let capabilityID: number, fulfillment: CostLine["fulfillment"];
      try {
        capabilityID = quoteV3Integer(2147483647)(rawID);
        fulfillment = quoteV3Choice(["direct", "supplier", "professional-coordination"] as const)(
          rawMode,
        );
      } catch {
        return fail(400);
      }
      const candidates = await quoteCatalogCandidates(p, req, scope, query, capabilityID);
      const candidate = candidates.capabilities.find((c) => c.id === capabilityID);
      if (original && original.price !== candidates.price?.id) return fail(409);
      if (!candidate || !candidates.price || !candidates.reference) {
        if (original) return fail(409);
        return { costs: [] };
      }
      const { subject } = candidate;
      const identity = `${subject.kind}:${subject.id}:${encodeURIComponent(subject.name)}`;
      if (original && original.subject !== identity) return fail(409);
      const { scopeRevision } = candidates.reference;
      const scenarioKey = [fulfillment, subject.kind, subject.id, capabilityID].join(":");
      const now = new Date().toISOString();
      const rows = await p.find({
        collection: "catalog-cost-versions",
        req,
        depth: 0,
        limit: 2,
        where: {
          and: [
            { team: { equals: scope.teamID } },
            { productKey: { equals: query.productKey } },
            { actionCode: { equals: query.actionCode } },
            { currency: { equals: query.currency } },
            { unit: { equals: query.unit } },
            { state: { equals: "effective" } },
            { scopeRevision: { equals: scopeRevision } },
            { scenarioKey: { equals: scenarioKey } },
            { validFrom: { less_than: query.endsAt } },
            { validUntil: { greater_than: query.startsAt } },
          ],
        },
      });
      if (rows.totalDocs !== rows.docs.length || rows.totalDocs > 1) return fail();
      const row = rows.docs[0];
      if (
        !row?.validFrom ||
        !row.validUntil ||
        row.validFrom > now ||
        row.validUntil <= query.endsAt
      )
        return { costs: [] };
      const cost = await resolveQuoteCost(
        p,
        req,
        scope,
        {
          ...query,
          quantity: 1,
          fulfillment,
          capabilityID,
          costVersionID: row.id,
          serviceWindow: query,
          responsibility: { execution: subject },
        },
        query.currency,
        scopeRevision,
      );
      return { costs: [{ id: row.id, version: row.version, unitCostMinor: cost.unitCostMinor }] };
    },
    { readOnly: true },
  );
}

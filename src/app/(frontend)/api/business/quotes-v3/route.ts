import { quoteHTTP, quoteHTTPQuery, quoteRecoveryID } from "@/server/business/quote-v3-http";
import { quoteV3StaffBodyLimit } from "@/lib/quote-v3-protocol";
import { CrmError } from "@/lib/crm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return quoteHTTP(request, async (p) => {
    const { authenticateCrm } = await import("@/server/crm/access");
    const actor = await authenticateCrm(p, request.headers);
    const { resource, fields } = quoteHTTPQuery(request.url);
    const team = request.headers.get("X-Quote-Team");
    if (resource === "review-checklist") {
      const { expectedQuoteUpdatedAt: updatedAt, ...target } = fields;
      if (
        typeof updatedAt !== "string" ||
        !Number.isFinite(Date.parse(updatedAt)) ||
        new Date(updatedAt).toISOString() !== updatedAt
      )
        throw new CrmError("报价更新时间无效", 400);
      const { readQuoteV3Private } = await import("@/server/business/quote-v3-projection");
      const result = await readQuoteV3Private(p, actor, target, {
        teamID: quoteRecoveryID(team),
        updatedAt,
      });
      return result.checklist;
    }
    if (resource === "cost-options") {
      const { quoteCatalogCostOptions } = await import("@/server/business/quote-v3-cost");
      const original = request.headers.get("X-Quote-Reference") ?? undefined;
      const expectedTeam =
        team === null && original === undefined ? undefined : quoteRecoveryID(team);
      return quoteCatalogCostOptions(p, actor, fields, expectedTeam, original);
    }
    const { quoteCatalogOptions } = await import("@/server/business/quote-v3-catalog");
    return quoteCatalogOptions(
      p,
      actor,
      fields,
      team === null ? undefined : quoteRecoveryID(team),
      request.headers.get("X-Quote-Parties") === "1",
    );
  });
}

export async function POST(request: Request) {
  const team = request.headers.get("X-Quote-Team");
  let key: string | undefined;
  const response = await quoteHTTP(request, async (p) => {
    const { authenticateCrm } = await import("@/server/crm/access");
    const actor = await authenticateCrm(p, request.headers);
    const { limitedJSON } = await import("@/server/content/auth");
    const { quoteV3Action } = await import("@/server/business/quote-v3-service");
    const input = await limitedJSON(request, quoteV3StaffBodyLimit);
    const result = await quoteV3Action(
      p,
      actor,
      input,
      team === null ? undefined : quoteRecoveryID(team),
    );
    if (team !== null) key = input.operationKey.toLowerCase();
    return result;
  });
  if (key) response.headers.set("X-Quote-Key", key);
  if (team !== null && [400, 409].includes(response.status))
    response.headers.set("X-Quote-Outcome", "not-applied");
  return response;
}

import { quoteHTTP, quoteHTTPQuery, quoteRecoveryID } from "@/server/business/quote-v3-http";
import { quoteV3StaffBodyLimit } from "@/lib/quote-v3-protocol";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return quoteHTTP(request, async (p) => {
    const { authenticateCrm } = await import("@/server/crm/access");
    const actor = await authenticateCrm(p, request.headers);
    const { resource, fields } = quoteHTTPQuery(request.url);
    const team = request.headers.get("X-Quote-Team");
    if (resource === "cost-options") {
      const { quoteCatalogCostOptions } = await import("@/server/business/quote-v3-cost");
      const price = request.headers.get("X-Quote-Price");
      const subject = request.headers.get("X-Quote-Subject");
      const original =
        price === null && subject === null ? undefined : { price: quoteRecoveryID(price), subject };
      const expectedTeam = team === null && !original ? undefined : quoteRecoveryID(team);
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

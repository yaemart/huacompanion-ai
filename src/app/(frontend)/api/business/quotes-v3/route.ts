import { quoteHTTP, quoteHTTPQuery } from "@/server/business/quote-v3-http";
import { quoteV3StaffBodyLimit } from "@/lib/quote-v3-protocol";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return quoteHTTP(request, async (p) => {
    const { authenticateCrm } = await import("@/server/crm/access");
    const actor = await authenticateCrm(p, request.headers);
    const { resource, fields } = quoteHTTPQuery(request.url);
    if (resource === "cost-options") {
      const { quoteCatalogCostOptions } = await import("@/server/business/quote-v3-cost");
      return quoteCatalogCostOptions(p, actor, fields);
    }
    const { quoteCatalogOptions } = await import("@/server/business/quote-v3-catalog");
    return quoteCatalogOptions(p, actor, fields);
  });
}

export function POST(request: Request) {
  return quoteHTTP(request, async (p) => {
    const { authenticateCrm } = await import("@/server/crm/access");
    const actor = await authenticateCrm(p, request.headers);
    const { limitedJSON } = await import("@/server/content/auth");
    const { quoteV3Action } = await import("@/server/business/quote-v3-service");
    return quoteV3Action(p, actor, await limitedJSON(request, quoteV3StaffBodyLimit));
  });
}

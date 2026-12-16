import { quoteHTTP, quoteRecoveryID } from "@/server/business/quote-v3-http";
import { authenticateQuoteV3Customer } from "@/server/customer/quote-v3-auth";
import { decideDelivery, readCustomerDelivery } from "@/server/delivery/decisions";
import { limitedJSON } from "@/server/content/auth";
import { CrmError } from "@/lib/crm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: Request) {
  return quoteHTTP(request, async (p) => {
    const principal = await authenticateQuoteV3Customer(p, request.headers);
    const params = new URL(request.url).searchParams;
    if (params.size !== 1) throw new CrmError("请核对服务单", 400);
    return readCustomerDelivery(p, principal, quoteRecoveryID(params.get("caseID")));
  });
}
export function POST(request: Request) {
  return quoteHTTP(request, async (p) => {
    const principal = await authenticateQuoteV3Customer(p, request.headers);
    return decideDelivery(p, principal, await limitedJSON(request, 8192));
  });
}

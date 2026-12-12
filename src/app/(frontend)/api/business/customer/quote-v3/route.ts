import { quoteHTTP } from "@/server/business/quote-v3-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return quoteHTTP(request, async (p) => {
    const { authenticateQuoteV3Customer } = await import("@/server/customer/quote-v3-auth");
    const principal = await authenticateQuoteV3Customer(p, request.headers);
    const { limitedJSON } = await import("@/server/content/auth");
    const { confirmQuoteV3 } = await import("@/server/customer/quote-v3-confirm");
    return confirmQuoteV3(p, principal, await limitedJSON(request, 5000));
  });
}

import { authenticateQuoteV3Customer } from "@/server/customer/quote-v3-auth";
import {
  customerDeliveryWorkspace,
  verifyWorkspaceAccess,
  confirmAmendment,
} from "@/server/delivery/amendment-confirm";
import { limitedJSON } from "@/server/content/auth";
import { quoteHTTP, quoteRecoveryID } from "@/server/business/quote-v3-http";
import { CrmError } from "@/lib/crm";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return quoteHTTP(request, async (p) => {
    const actor = await authenticateQuoteV3Customer(p, request.headers);
    const params = new URL(request.url).searchParams;
    if (params.size === 2 && params.get("verify") === "1")
      return verifyWorkspaceAccess(p, actor, quoteRecoveryID(params.get("caseID")));
    if (params.size !== 1) throw new CrmError("请核对服务单", 400);
    return customerDeliveryWorkspace(p, actor, quoteRecoveryID(params.get("caseID")));
  });
}
export function POST(request: Request) {
  return quoteHTTP(request, async (p) => {
    const principal = await authenticateQuoteV3Customer(p, request.headers);
    return confirmAmendment(p, principal, await limitedJSON(request, 8192));
  });
}

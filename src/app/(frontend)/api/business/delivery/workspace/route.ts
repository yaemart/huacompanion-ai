import { authenticateCrm } from "@/server/crm/access";
import { staffDeliveryWorkspace } from "@/server/delivery/staff-workspace";
import { quoteHTTP, quoteRecoveryID } from "@/server/business/quote-v3-http";
import { CrmError } from "@/lib/crm";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return quoteHTTP(request, async (p) => {
    const actor = await authenticateCrm(p, request.headers);
    const params = new URL(request.url).searchParams;
    if (params.size !== 1) throw new CrmError("请核对服务单", 400);
    return staffDeliveryWorkspace(p, actor, quoteRecoveryID(params.get("caseID")));
  });
}

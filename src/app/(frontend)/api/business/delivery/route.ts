import { CrmError } from "@/lib/crm";
import { authenticateCrm } from "@/server/crm/access";
import { deliveryEnvironmentMatches } from "@/server/delivery/transaction";
import {
  listPendingDeliveries,
  parseDeliveryQuery,
  readItemizationState,
} from "@/server/delivery/pending";
import { supportPayload } from "@/server/support/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  try {
    if (!deliveryEnvironmentMatches()) throw new CrmError("交付读取暂不可用", 503);
    const p = await supportPayload();
    const actor = await authenticateCrm(p, request.headers);
    const query = parseDeliveryQuery(new URL(request.url).searchParams);
    const result =
      query.kind === "detail"
        ? await readItemizationState(p, actor, query.caseID)
        : await listPendingDeliveries(p, actor, query, query.cursor);
    return Response.json(result, { headers });
  } catch (error) {
    return Response.json(
      { error: "交付查询未完成" },
      { status: error instanceof CrmError ? error.status : 503, headers },
    );
  }
}

import { CrmError } from "@/lib/crm";
import { authenticateCrm } from "@/server/crm/access";
import { deliveryEnvironmentMatches, DeliveryCommitUnknown } from "@/server/delivery/transaction";
import { itemizeConfirmedQuote } from "@/server/delivery/itemize";
import { checkOrigin, limitedJSON } from "@/server/content/auth";
import { ContentError } from "@/server/content/error";
import {
  listPendingDeliveries,
  parseDeliveryQuery,
  readItemizationState,
} from "@/server/delivery/pending";
import { supportPayload } from "@/server/support/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  try {
    if (!deliveryEnvironmentMatches()) throw new CrmError("建项暂不可用", 503);
    checkOrigin(request);
    const p = await supportPayload();
    const actor = await authenticateCrm(p, request.headers);
    if (new URL(request.url).search) throw new CrmError("请核对建项请求", 400);
    const result = await itemizeConfirmedQuote(p, actor, await limitedJSON(request, 4096));
    return Response.json(result, { headers });
  } catch (error) {
    const status = error instanceof CrmError || error instanceof ContentError ? error.status : 503;
    return Response.json(
      error instanceof DeliveryCommitUnknown
        ? { error: error.message, outcome: error.outcome }
        : { error: "未能完成建项，请重新核对" },
      { status, headers },
    );
  }
}

export async function GET(request: Request) {
  try {
    if (!deliveryEnvironmentMatches()) throw new CrmError("交付读取暂不可用", 503);
    const p = await supportPayload();
    const actor = await authenticateCrm(p, request.headers);
    const expected = request.headers.get("X-Delivery-Actor");
    if (expected !== null && expected !== String(actor.id))
      throw new CrmError("员工身份已变化", 403);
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

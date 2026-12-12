import { supportAuth, supportPayload } from "@/server/support/auth";
import { NotFound } from "payload";
import { CrmError } from "@/lib/crm";
import { ContentError } from "@/server/content/error";
import { customerBusinessError } from "@/server/customer/business-projection";
import { checkOrigin, limitedJSON, failure } from "@/server/content/auth";
import { businessRead, businessAction, businessCaseForInquiry } from "@/server/business/service";
import { authenticateCrm } from "@/server/crm/access";
export const runtime = "nodejs";
export async function GET(req: Request) {
  try {
    const p = await supportPayload();
    const user = await authenticateCrm(p, req.headers).catch((e: unknown) => {
      if (e instanceof CrmError) throw new ContentError("请使用客服运营账号登录", 403);
      throw e;
    });
    const query = new URL(req.url).searchParams;
    const data = query.has("inquiry")
      ? await businessCaseForInquiry(p, user, query.get("inquiry"))
      : await businessRead(p, user, query.get("id"));
    return Response.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    return failure(
      e instanceof NotFound ? new ContentError("业务不可用", 404) : customerBusinessError(e),
    );
  }
}
export async function POST(req: Request) {
  try {
    checkOrigin(req);
    const { p, user } = await supportAuth(req.headers);
    // Each of 30 quote items can contain two 2,000-character explanations.
    return Response.json(await businessAction(p, user, await limitedJSON(req, 1000000)), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    return failure(e);
  }
}

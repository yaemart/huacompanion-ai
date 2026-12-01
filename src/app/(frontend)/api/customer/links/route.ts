import { ContentError } from "@/server/content/service";
import { customerBusinessError } from "@/server/customer/business-projection";
import { supportPayload } from "@/server/support/auth";
import { authenticateCrm } from "@/server/crm/access";
import { checkOrigin, limitedJSON, failure } from "@/server/content/auth";
import { linkCustomerInquiry, revokeCustomerInquiry } from "@/server/customer/service";
export const runtime = "nodejs";
const validID = (id: unknown) =>
  (typeof id === "number" || typeof id === "string") &&
  /^[1-9][0-9]*$/.test(String(id)) &&
  Number.isSafeInteger(Number(id)) &&
  Number(id) <= 2147483647;
export async function POST(req: Request) {
  try {
    checkOrigin(req);
    const input = await limitedJSON(req, 4096);
    if (
      !input ||
      !["link", "revoke"].includes(input.action) ||
      Object.keys(input).some(
        (key) =>
          ![
            "action",
            "inquiryID",
            "email",
            "reason",
            "expectedActorID",
            "expectedCustomerID",
            ...(input.action === "link" ? ["conversationID"] : []),
          ].includes(key),
      ) ||
      (input.expectedCustomerID !== undefined &&
        (typeof input.expectedCustomerID !== "number" || !validID(input.expectedCustomerID))) ||
      !validID(input.inquiryID) ||
      (input.conversationID !== undefined && !validID(input.conversationID))
    )
      throw new ContentError("授权请求格式无效", 400);
    const p = await supportPayload();
    const user = await authenticateCrm(p, req.headers);
    if (
      input.expectedActorID !== undefined &&
      (!validID(input.expectedActorID) || Number(input.expectedActorID) !== Number(user.id))
    )
      throw new ContentError("发起身份已变化", 403);
    return Response.json(
      await (input.action === "revoke"
        ? revokeCustomerInquiry(p, user, input)
        : linkCustomerInquiry(p, user, input)),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return failure(customerBusinessError(e));
  }
}

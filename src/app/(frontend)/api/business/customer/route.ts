import { quoteConfirmationSession } from "@/lib/customer";
import { quoteConfirmationSessionHeader } from "@/lib/quote-v3-types";
import { bindCustomerQuery } from "@/lib/customer-request";
import { customerBusinessError } from "@/server/customer/business-projection";
import { supportPayload } from "@/server/support/auth";
import { customerSession } from "@/server/customer/service";
import { checkOrigin, limitedJSON, failure } from "@/server/content/auth";
import { customerBusinessRead, confirmQuote } from "@/server/business/service";
export const runtime = "nodejs";
export async function GET(req: Request) {
  try {
    const p = await supportPayload();
    const c = await customerSession(p, req.headers);
    const mode = req.headers.get(quoteConfirmationSessionHeader);
    const recovery = mode === "read";
    return Response.json(
      await customerBusinessRead(
        p,
        c,
        bindCustomerQuery(new URL(req.url).searchParams, c.id),
        mode === "offer"
          ? { confirmationSession: quoteConfirmationSession(p.secret, c) }
          : recovery,
      ),
      {
        headers: {
          "Cache-Control": "no-store",
          ...(recovery && {
            [quoteConfirmationSessionHeader]: quoteConfirmationSession(p.secret, c),
          }),
        },
      },
    );
  } catch (e) {
    return failure(customerBusinessError(e));
  }
}
export async function POST(req: Request) {
  try {
    checkOrigin(req);
    const p = await supportPayload();
    const c = await customerSession(p, req.headers);
    return Response.json(await confirmQuote(p, c, await limitedJSON(req, 5000)), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    return failure(customerBusinessError(e));
  }
}

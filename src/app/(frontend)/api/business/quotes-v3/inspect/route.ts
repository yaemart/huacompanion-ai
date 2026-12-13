import { quoteV3StaffBodyLimit } from "@/lib/quote-v3-protocol";
import { quoteHTTP, quoteRecoveryID } from "@/server/business/quote-v3-http";

export const runtime = "nodejs";
export function POST(r: Request) {
  return quoteHTTP(r, async (p) => {
    const { authenticateCrm } = await import("@/server/crm/access");
    const actor = await authenticateCrm(p, r.headers);
    const team = quoteRecoveryID(r.headers.get("X-Quote-Team"));
    const { limitedBody } = await import("@/server/content/auth");
    const body = await limitedBody(r, quoteV3StaffBodyLimit);
    const { inspectStaffQuote } = await import("@/server/business/quote-v3-service");
    return inspectStaffQuote(p, actor, team, body.toString("utf8"));
  });
}

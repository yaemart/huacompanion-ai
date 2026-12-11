import type { Payload } from "payload";
import { isAdmin, isManager } from "../../cms/access";
import { catalogInstant } from "../../lib/catalog-pricing";
import { quoteV3Record } from "../../lib/quote-v3-contract";
import { parseQuoteV3StaffCommand } from "../../lib/quote-v3-protocol";
import type { QuoteV3StaffResult } from "../../lib/quote-v3-types";
import { currentNativeActor, type CrmActor } from "../crm/access";
import { quoteV3Transaction } from "./quote-v3-transaction";
import { quoteCatalogFail as fail } from "./quote-v3-catalog";
import { readQuoteV3Receipt } from "./quote-v3-receipts";
import { createQuoteV3 } from "./quote-v3-create";
import { reviewQuoteV3 } from "./quote-v3-review";
import { lifecycleQuoteV3 } from "./quote-v3-lifecycle";

export async function quoteV3Action(
  p: Payload,
  user: CrmActor,
  raw: unknown,
): Promise<QuoteV3StaffResult> {
  return quoteV3Transaction(p, async (req) => {
    let intent: ReturnType<typeof parseQuoteV3StaffCommand>;
    try {
      const row = quoteV3Record(raw);
      // A receipt remains replayable after expiry. Fresh writes validate actual time again.
      const clock =
        row.action === "quote"
          ? new Date(
              Date.parse(catalogInstant(quoteV3Record(row.quote).expiresAt)) - 366 * 86400000,
            ).toISOString()
          : new Date().toISOString();
      intent = parseQuoteV3StaffCommand(raw, clock);
    } catch {
      return fail(400);
    }
    const actor = await currentNativeActor(p, user, req);
    if (actor.id !== intent.expectedActorID) return fail(403);
    if (intent.action === "review" && (!isManager(actor) || (intent.selfReview && !isAdmin(actor))))
      return fail(403);
    if (
      intent.action === "quote" &&
      !isManager(actor) &&
      intent.quote.lines.some((line) => Object.hasOwn(line, "costVersionID"))
    )
      return fail(403);
    const prior = await readQuoteV3Receipt(p, user, JSON.stringify(intent), req);
    if (prior) {
      if (intent.action === "stage") {
        if (prior.quote !== null || prior.quoteRevision !== null) return fail();
        return {
          case: prior.case,
          quote: null,
          quoteRevision: null,
          eventID: prior.eventID,
          duplicate: true,
        };
      }
      if (prior.quote === null || prior.quoteRevision === null) return fail();
      return {
        case: prior.case,
        quote: prior.quote,
        quoteRevision: prior.quoteRevision,
        eventID: prior.eventID,
        duplicate: true,
      };
    }
    return intent.action === "quote"
      ? createQuoteV3(p, user, intent, req)
      : intent.action === "submit-review" || intent.action === "review"
        ? reviewQuoteV3(p, user, intent, req)
        : lifecycleQuoteV3(p, user, intent, req);
  });
}

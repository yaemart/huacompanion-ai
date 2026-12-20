import { signJoint } from "../finance/sign";
import { deliveryContext } from "../delivery/resource-transaction";
import { requiresTerms } from "../finance/terms-scope";
import { APIError, type Payload } from "payload";
import type { ServiceQuote } from "../../../payload-types";
import { sql } from "@payloadcms/db-postgres";
import { relationID } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import { ContentError } from "../content/service";
import { parseQuoteV3Confirm } from "../../lib/quote-v3-protocol";
import { validateQuoteV3Stored } from "../../lib/quote-v3-contract";
import { executeSQL } from "../db-types";
import { quoteV3Transaction } from "../business/quote-v3-transaction";
import { readQuoteV3ConfirmationState, writeQuoteV3Receipt } from "../business/quote-v3-receipts";
import { emitBusinessEvent } from "../business/service";
import type { QuoteV3CustomerPrincipal } from "./quote-v3-auth";
import {
  confirmFail as fail,
  requireConfirmationTime,
  verifyConfirmationReferences,
} from "./quote-v3-references";

export async function confirmQuoteV3(
  p: Payload,
  principal: QuoteV3CustomerPrincipal,
  raw: unknown,
): Promise<{ case: number; quote: number; duplicate?: boolean }> {
  return quoteV3Transaction(p, async (req) => {
    let intent: ReturnType<typeof parseQuoteV3Confirm>;
    try {
      intent = parseQuoteV3Confirm(raw);
    } catch {
      return fail(400);
    }
    try {
      const canonical = JSON.stringify(intent);
      const { caseID, customerID, prior } = await readQuoteV3ConfirmationState(
        p,
        principal,
        canonical,
        req,
      );
      if (prior) {
        if (prior.quote !== intent.quote || prior.fingerprint !== intent.expectedQuoteFingerprint)
          return fail();
        return { case: prior.case, quote: intent.quote, duplicate: true };
      }
      const meta = await p.db.findOne<ServiceQuote>({
        collection: "service-quotes",
        where: { id: { equals: intent.quote } },
        req,
      });
      if (!meta || meta.id !== intent.quote || meta.lineFormat !== 3) return fail(404);
      if (relationID(meta.serviceCase) !== caseID) return fail();
      const c = await p.findByID({ collection: "service-cases", id: caseID, depth: 0, req });
      if (c.id !== caseID) return fail();
      const quote = validateQuoteV3Stored(meta);
      if (
        meta.status !== "sent" ||
        c.stage !== "awaiting-confirmation" ||
        relationID(c.latestQuote) !== quote.id ||
        meta.updatedAt !== intent.expectedQuoteUpdatedAt ||
        quote.contractFingerprint !== intent.expectedQuoteFingerprint ||
        !Number.isSafeInteger(c.revision + 1)
      )
        return fail(409);
      // The server scope selects the protocol. Already signed history replayed above.
      const joint = await requiresTerms(p, req, caseID);
      if (joint !== (intent.confirmationVersion === 3)) return fail(409);
      const payment = joint ? await deliveryContext(p, req) : null;
      const inquiry = await p.findByID({
        collection: "inquiries",
        id: relationID(c.inquiry)!,
        depth: 0,
        req,
      });
      if (inquiry.id !== relationID(c.inquiry)) return fail();
      const team = relationID(inquiry.team);
      if (typeof team !== "number" || meta.reviewStatus !== "approved") return fail();
      await verifyConfirmationReferences(p, req, quote, team);
      await executeSQL(
        p,
        (await req.transactionID)!,
        sql`SELECT set_config('hua.quote_v3_write','on',true)`,
      );
      const at = new Date(
        Math.max(Date.now(), Date.parse(meta.updatedAt) + 1, Date.parse(c.updatedAt) + 1),
      ).toISOString();
      requireConfirmationTime(quote, at);
      await p.db.updateOne({
        collection: "service-quotes",
        id: quote.id,
        req,
        data: { status: "accepted", confirmedBy: customerID, confirmedAt: at, updatedAt: at },
      });
      await p.db.updateOne({
        collection: "service-cases",
        id: c.id,
        req,
        data: {
          stage: "accepted",
          acceptedQuote: quote.id,
          revision: c.revision + 1,
          resourceConfirmed: false,
          updatedAt: at,
        },
      });
      const event = await p.create({
        collection: "service-events",
        req,
        data: {
          serviceCase: c.id,
          dedupe: `quote-v3:customer:${customerID}:${intent.key}`,
          action: "confirm",
          actor: null,
          customer: customerID,
          reason: null,
          createdAt: at,
          updatedAt: at,
          detail: {
            protocol: "quote-v3",
            quote: quote.id,
            quoteRevision: quote.revision,
            contractFingerprint: quote.contractFingerprint,
            code: "accepted",
          },
        },
      });
      await emitBusinessEvent(p, inquiry, c, event, req);
      const result = {
        case: c.id,
        quote: quote.id,
        quoteRevision: quote.revision,
        eventID: event.id,
        fingerprint: quote.contractFingerprint,
      };
      const receipt = await writeQuoteV3Receipt(p, principal, canonical, result, req);
      if (payment) await signJoint(payment, receipt);
      return { case: c.id, quote: quote.id };
    } catch (error) {
      const code =
        error instanceof CrmError || error instanceof ContentError || error instanceof APIError
          ? error.status
          : 503;
      return fail([400, 401, 403, 404, 409, 503].includes(code) ? code : 503);
    }
  });
}

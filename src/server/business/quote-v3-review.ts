import { checkJointIntent, recordTermsReview } from "../finance/terms";
import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import type { QuoteV3StaffCommand } from "../../lib/quote-v3-types";
import { allowsQuoteV3SubmissionAndSend } from "../../lib/business";
import { quoteV3Integer } from "../../lib/quote-v3-contract";
import type { CrmActor } from "../crm/access";
import { executeSQL } from "../db-types";
import { quoteCatalogContext, quoteCatalogFail as fail } from "./quote-v3-catalog";
import {
  revalidateQuoteV3Review,
  prepareQuoteV3Decision,
  writeQuoteV3ReviewProof,
} from "./quote-v3-revalidate";
import { writeQuoteV3Receipt } from "./quote-v3-receipts";

export async function reviewQuoteV3(
  p: Payload,
  user: CrmActor,
  intent: QuoteV3StaffCommand,
  req: PayloadRequest,
) {
  try {
    if (intent.action !== "submit-review" && intent.action !== "review") return fail();
    const scope = await quoteCatalogContext(p, user, intent, req, true);
    const c = await p.findByID({ collection: "service-cases", id: scope.caseID, depth: 0, req });
    if (
      (intent.action === "submit-review" && !allowsQuoteV3SubmissionAndSend(c.stage)) ||
      !Number.isSafeInteger(c.revision + 1)
    )
      return fail(409);
    const material =
      intent.action === "review"
        ? await prepareQuoteV3Decision(p, user, req, scope, intent)
        : await revalidateQuoteV3Review(
            p,
            user,
            req,
            scope,
            intent.quote,
            intent.expectedQuoteUpdatedAt,
            intent.operationKey,
          );
    const { quote: q, updatedAt } = material;
    const payment = await checkJointIntent(p, req, q, intent.jointDigest);
    const at = new Date(
      Math.max(Date.now(), Date.parse(updatedAt) + 1, Date.parse(c.updatedAt) + 1),
    ).toISOString();
    await executeSQL(
      p,
      (await req.transactionID)!,
      sql`SELECT set_config('hua.quote_v3_write','on',true)`,
    );
    await p.db.updateOne({
      collection: "service-quotes",
      id: q.id,
      req,
      data: {
        reviewStatus: intent.action === "review" ? intent.decision : "pending",
        reviewedBy: intent.action === "review" ? scope.actorID : null,
        reviewedAt: intent.action === "review" ? at : null,
        reviewReason: null,
        updatedAt: at,
      },
    });
    await p.db.updateOne({
      collection: "service-cases",
      id: c.id,
      req,
      data: { revision: c.revision + 1, updatedAt: at },
    });
    const event = await p.db.create({
      collection: "service-events",
      req,
      data: {
        serviceCase: c.id,
        dedupe: `quote-v3:staff:${scope.actorID}:${intent.operationKey}`,
        action: intent.action,
        actor: scope.actorID,
        reason: null,
        createdAt: at,
        updatedAt: at,
        detail: {
          protocol: "quote-v3",
          quote: q.id,
          quoteRevision: q.revision,
          contractFingerprint: q.contractFingerprint,
          code: intent.action === "review" ? intent.decision : "pending",
        },
      },
    });
    const result = {
      case: c.id,
      quote: q.id,
      quoteRevision: q.revision,
      eventID: quoteV3Integer(2147483647)(event.id),
    };
    if ("handle" in material)
      await writeQuoteV3ReviewProof(p, req, material.handle, result.eventID);
    if (payment && intent.action === "review" && intent.decision === "approved")
      await recordTermsReview(payment, scope.actorID, result.eventID);
    await writeQuoteV3Receipt(p, user, JSON.stringify(intent), result, req);
    return result;
  } catch (error) {
    const status = error && typeof error === "object" ? Reflect.get(error, "status") : undefined;
    return fail([400, 401, 403, 404, 409, 503].includes(status) ? status : 503);
  }
}

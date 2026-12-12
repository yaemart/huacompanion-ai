import { createHash, createHmac } from "node:crypto";
import { requireAccessTarget } from "../customer/access-auth";
import type { Payload, PayloadRequest } from "payload";
import { isAdmin, isManager } from "../../cms/access";
import { catalogInstant } from "../../lib/catalog-pricing";
import { quoteV3Record } from "../../lib/quote-v3-contract";
import { parseQuoteV3StaffCommand } from "../../lib/quote-v3-protocol";
import type { QuoteV3StaffCommand, QuoteV3StaffResult } from "../../lib/quote-v3-types";
import { currentNativeActor, type CrmActor } from "../crm/access";
import { quoteV3Transaction } from "./quote-v3-transaction";
import { quoteCatalogFail as fail } from "./quote-v3-catalog";
import { readQuoteV3Receipt } from "./quote-v3-receipts";
import { createQuoteV3 } from "./quote-v3-create";
import { reviewQuoteV3 } from "./quote-v3-review";
import { lifecycleQuoteV3 } from "./quote-v3-lifecycle";

async function withStaffIntent<T>(
  p: Payload,
  user: CrmActor,
  raw: unknown,
  teamID: number | undefined,
  readOnly: boolean,
  handle: (req: PayloadRequest, intent: QuoteV3StaffCommand) => T | Promise<T>,
) {
  async function execute(req: PayloadRequest) {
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
    if (teamID !== undefined) {
      const target = await requireAccessTarget(
        p,
        actor,
        { kind: "service-case", id: intent.caseID },
        req,
      );
      if (target.teamID !== teamID) return fail(403);
    }
    return handle(req, intent);
  }
  return quoteV3Transaction(p, execute, { readOnly });
}

export function inspectStaffQuote(p: Payload, user: CrmActor, teamID: number, body: string) {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
    // JSON.parse discards shadowed members. Count member separators outside strings
    // so their hidden bytes can never be sealed into a persisted employee intent.
    const members = (json: string) => json.replace(/"(?:\\.|[^"\\])*"/gs, "").split(":").length;
    if (members(body) !== members(JSON.stringify(raw))) return fail(400);
  } catch {
    return fail(400);
  }
  return withStaffIntent(p, user, raw, teamID, true, (_req, intent) => {
    const digest = createHash("sha256").update(JSON.stringify(intent)).digest("hex");
    const seal = createHmac("sha256", p.secret)
      .update(JSON.stringify(["staff-quote-intent-v1", teamID, digest, body]))
      .digest("hex");
    return {
      actorID: intent.expectedActorID,
      caseID: intent.caseID,
      teamID,
      action: intent.action,
      operationKey: intent.operationKey,
      digest,
      seal,
    };
  });
}

export function quoteV3Action(
  p: Payload,
  user: CrmActor,
  raw: unknown,
  teamID?: number,
): Promise<QuoteV3StaffResult> {
  return withStaffIntent<QuoteV3StaffResult>(p, user, raw, teamID, false, async (req, intent) => {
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
      ? createQuoteV3(p, user, intent, req, teamID === undefined ? 413 : 409)
      : intent.action === "submit-review" || intent.action === "review"
        ? reviewQuoteV3(p, user, intent, req)
        : lifecycleQuoteV3(p, user, intent, req);
  });
}

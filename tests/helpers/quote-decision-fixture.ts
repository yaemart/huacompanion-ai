import type { Team } from "../../payload-types";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { CrmActor } from "../../src/server/crm/access";
import type { QuoteV3ReviewSets } from "../../src/lib/quote-v3-types";
import { quoteV3Integer } from "../../src/lib/quote-v3-contract";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteSubmissionFixture } from "./quote-submission-fixture";

export async function quoteDecisionFixture(
  p: Payload,
  complex: boolean | "delivery" = true,
  expiresAt?: string,
  sharedTeam?: Team,
) {
  const x = await quoteSubmissionFixture(p, complex, expiresAt, false, sharedTeam);
  await quoteV3Action(p, x.f.actor, await x.command());
  const manager = x.f.actors.get(x.f.manager.id)!;
  // Independently expected from the fixture: line1 known, line0/2 unknown, line2 adjusted/collected.
  const required: QuoteV3ReviewSets = {
    responsibility: x.quote.lines.map((l) => l.lineId).sort(),
    priceAdjustment: complex ? [x.quote.lines[2].lineId] : [],
    collection: complex ? [x.quote.lines[2].lineId] : [],
    unknownCost: complex
      ? [x.quote.lines[0].lineId, x.quote.lines[2].lineId].sort()
      : [x.quote.lines[0].lineId],
  };
  async function decision(actor: CrmActor = manager, result: "approved" | "rejected" = "approved") {
    return {
      protocol: "quote-v3" as const,
      action: "review" as const,
      expectedActorID: quoteV3Integer(2147483647)(actor.id),
      caseID: x.saved.case,
      expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: x.saved.case }))
        .revision,
      operationKey: randomUUID(),
      quote: x.quote.id,
      expectedQuoteUpdatedAt: (await x.row())!.updatedAt,
      decision: result,
      reason: "REVIEW_PRIVATE_RAW_REASON 明确确认当前责任和未知成本",
      selfReview: false,
      confirmations: structuredClone(required),
    };
  }
  return { ...x, manager, required, decision };
}

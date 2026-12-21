import type { Team } from "../../payload-types";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { CrmActor } from "../../src/server/crm/access";
import { quoteV3Integer } from "../../src/lib/quote-v3-contract";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteDecisionFixture } from "./quote-decision-fixture";
import type { quoteCommandFixture } from "./quote-command-fixture";
import type { QuoteV3CreateIntent } from "../../src/lib/quote-v3-types";
import type { ServiceQuote } from "../../payload-types";
import { validateQuoteV3Stored } from "../../src/lib/quote-v3-contract";

export async function quoteLifecycleFixture(
  p: Payload,
  complex: boolean | "delivery" = true,
  expiresAt?: string,
  sharedTeam?: Team,
) {
  const x = await quoteDecisionFixture(p, complex, expiresAt, sharedTeam);
  await quoteV3Action(p, x.manager, await x.decision());
  const send = async (actor: CrmActor = x.f.actor) => ({
    ...(await x.command(actor)),
    action: "send" as const,
  });
  const withdraw = async (actor: CrmActor = x.f.actor) => ({
    ...(await x.command(actor)),
    action: "withdraw" as const,
    reason: "Explicit fictional withdrawal",
  });
  const stage = async (
    target: "discovery" | "quoting" | "paused" | "cancelled" = "paused",
    actor: CrmActor = x.f.actor,
  ) => ({
    protocol: "quote-v3" as const,
    action: "stage" as const,
    expectedActorID: quoteV3Integer(2147483647)(actor.id),
    caseID: x.saved.case,
    expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: x.saved.case }))
      .revision,
    operationKey: randomUUID(),
    stage: target,
    reason: "Explicit fictional stage change",
  });
  return { ...x, send, withdraw, stage };
}

export async function approveSingleUnknownLifecycle(
  p: Payload,
  f: Awaited<ReturnType<typeof quoteCommandFixture>>,
  body: QuoteV3CreateIntent,
) {
  const saved = await quoteV3Action(p, f.actor, body);
  const row = () =>
    p.db.findOne<ServiceQuote>({
      collection: "service-quotes",
      where: { id: { equals: saved.quote } },
    });
  const quote = validateQuoteV3Stored(await row());
  const command = async () => ({
    protocol: "quote-v3" as const,
    action: "send" as const,
    expectedActorID: f.operator.id,
    caseID: saved.case,
    expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: saved.case }))
      .revision,
    operationKey: randomUUID(),
    quote: quote.id,
    expectedQuoteUpdatedAt: (await row())!.updatedAt,
  });
  await quoteV3Action(p, f.actor, { ...(await command()), action: "submit-review" });
  await quoteV3Action(p, f.actors.get(f.manager.id)!, {
    ...(await command()),
    action: "review",
    expectedActorID: f.manager.id,
    decision: "approved",
    reason: "Explicit single unknown confirmation",
    selfReview: false,
    confirmations: {
      responsibility: quote.lines.map((line) => line.lineId),
      priceAdjustment: [],
      collection: [],
      unknownCost: quote.lines.map((line) => line.lineId),
    },
  });
  return { f, quote, row, saved, send: command };
}

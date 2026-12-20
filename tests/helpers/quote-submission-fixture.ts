import type { Team } from "../../payload-types";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { ServiceQuote } from "../../payload-types";
import type { CrmActor } from "../../src/server/crm/access";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { validateQuoteV3Stored, quoteV3Integer } from "../../src/lib/quote-v3-contract";
import { quoteCommandFixture } from "./quote-command-fixture";
import { assemblyCost, assemblyProvider } from "./quote-assembly-fixture";

export async function quoteSubmissionFixture(
  p: Payload,
  complex: boolean | "delivery" = false,
  expiresAt?: string,
  templated = false,
  sharedTeam?: Team,
) {
  const f = await quoteCommandFixture(p, sharedTeam);
  const body = structuredClone(f.intent);
  let cost: Awaited<ReturnType<typeof assemblyCost>> | undefined;
  if (complex) {
    cost = await assemblyCost(f);
    const provider = await assemblyProvider(f);
    await p.updateGlobal({
      slug: "public-company-settings",
      user: f.admin,
      data: { allowQuoteCollection: true },
    });
    body.expectedActorID = f.admin.id;
    body.quote.lines = Array.from({ length: 3 }, () => ({
      ...structuredClone(body.quote.lines[0]),
      clientLineKey: randomUUID(),
    }));
    body.quote.lines[1].costVersionID = cost.id;
    if (complex === "delivery") {
      const [hourly, , third] = body.quote.lines;
      hourly.unit = "per-hour";
      hourly.quantity = 10;
      hourly.priceID = (await f.createPrice({ unit: hourly.unit })).id;
      hourly.capabilityID = f.alternative.id;
      hourly.responsibility.execution = {
        ...hourly.responsibility.execution,
        kind: "staff",
        id: f.other.id,
      };
      third.capabilityID = (await f.createCapability(f.admin)).id;
      third.responsibility.execution = {
        ...third.responsibility.execution,
        kind: "staff",
        id: f.admin.id,
      };
    }
    body.quote.lines[2].adjustment = {
      unitMinor: 0,
      reason: "ADJUST_PRIVATE_REASON",
      customerNote: "Explicit public free adjustment",
    };
    body.quote.lines[2].paymentArrangement = {
      kind: "hua-collects-for-third-party",
      thirdPartyFeeNote: "Public third-party fee note",
      depositNote: "Public deposit note",
      collection: {
        beneficiary: {
          kind: "provider",
          id: provider.id,
          basisRef: "BENEFICIARY_PRIVATE_BASIS",
          duty: "Public beneficiary duty",
        },
        reason: "COLLECTION_PRIVATE_REASON",
        customerNote: "Public collection disclosure",
      },
    };
  }
  if (templated) {
    const settings = await p.updateGlobal({
      slug: "quote-template-settings",
      user: f.admin,
      data: {
        templates: [
          {
            category: "arrival",
            enabled: true,
            included: body.quote.included,
            excluded: body.quote.excluded,
            terms: body.quote.terms,
          },
        ],
      },
    });
    body.quote.termsSource = {
      kind: "template",
      templateKey: "arrival",
      sourceUpdatedAt: settings.updatedAt!,
    };
  }
  if (expiresAt) body.quote.expiresAt = expiresAt;
  const saved = await quoteV3Action(p, f.actors.get(body.expectedActorID)!, body);
  const row = () =>
    p.db.findOne<ServiceQuote>({
      collection: "service-quotes",
      where: { id: { equals: saved.quote } },
    });
  const quote = validateQuoteV3Stored(await row());
  const command = async (actor: CrmActor = f.actor) => ({
    protocol: "quote-v3" as const,
    action: "submit-review" as const,
    expectedActorID: quoteV3Integer(2147483647)(actor.id),
    caseID: saved.case,
    expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: saved.case }))
      .revision,
    operationKey: randomUUID(),
    quote: quote.id,
    expectedQuoteUpdatedAt: (await row())!.updatedAt,
  });
  return { f, body, saved, row, quote, command, cost };
}

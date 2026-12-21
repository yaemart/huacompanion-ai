import type { Team } from "../../payload-types";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import { parseQuoteV3Create } from "../../src/lib/quote-v3-input";
import { quoteOptionsFixture } from "./quote-options-fixture";

export async function quoteCommandFixture(p: Payload, sharedTeam?: Team) {
  const f = await quoteOptionsFixture(p, sharedTeam);
  const party = (kind: "company" | "staff", id?: number) => ({
    kind,
    ...(id ? { id } : {}),
    basisRef: "PRIVATE_PARTY_BASIS",
    duty: "Explicit public duty",
  });
  const intent = parseQuoteV3Create(
    {
      protocol: "quote-v3",
      action: "quote",
      expectedActorID: f.operator.id,
      caseID: f.own.c.id,
      expectedCaseRevision: f.own.c.revision,
      operationKey: randomUUID(),
      quote: {
        title: "Fictional assembled contract",
        scope: "Explicit scope",
        included: "Explicit included",
        excluded: "No outcome guarantee",
        terms: "Explicit terms",
        currency: "CNY",
        expiresAt: f.at(48),
        termsSource: { kind: "manual", note: "Explicit terms source" },
        lines: [
          {
            clientLineKey: randomUUID(),
            label: "Fictional coordination",
            quantity: 2,
            productKey: f.query.productKey,
            actionCode: f.query.actionCode,
            unit: "per-action",
            priceID: f.price.id,
            capabilityID: f.capability.id,
            serviceWindow: {
              city: "shanghai",
              language: "en",
              startsAt: f.at(24),
              endsAt: f.at(25),
            },
            fulfillment: "direct",
            responsibility: {
              execution: party("staff", f.operator.id),
              undertaking: party("company"),
              contracting: party("company"),
              payee: party("company"),
              aftercare: party("company"),
              huaCommitment: {
                ...party("company"),
                limitations: "No professional outcome promise",
              },
            },
            paymentArrangement: {
              kind: "pay-hua",
              thirdPartyFeeNote: "No unstated third-party fee",
              depositNote: "No deposit implied",
              collection: null,
            },
            adjustment: null,
            conditionsAcknowledgement: null,
          },
        ],
      },
    },
    new Date().toISOString(),
  );
  const actor = f.actors.get(f.operator.id)!;
  return { ...f, intent, actor };
}

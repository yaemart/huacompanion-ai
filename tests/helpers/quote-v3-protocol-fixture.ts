import { quoteV3ContractFixture } from "./quote-v3-contract-fixture.ts";

export const protocolNow = "2026-12-09T00:00:00.000Z";
export const protocolKey = "12345678-1234-4234-8234-123456789abc";
export function staffQuoteV3Fixture() {
  return {
    protocol: "quote-v3",
    expectedActorID: 7,
    caseID: 17,
    expectedCaseRevision: 2,
    operationKey: protocolKey,
    action: "send",
    quote: 51,
    expectedQuoteUpdatedAt: "2026-12-08T00:00:00.000Z",
  };
}
export function customerQuoteV3Fixture() {
  return {
    action: "confirm",
    quote: 51,
    key: protocolKey,
    expectedCustomerID: 4,
    expectedQuoteUpdatedAt: "2026-12-08T00:00:00.000Z",
    expectedQuoteFingerprint: quoteV3ContractFixture().contractFingerprint,
    confirmationVersion: 2,
  };
}
export function privateQuoteV3Fixture() {
  const quote = quoteV3ContractFixture();
  const company = () => ({ kind: "company", basisRef: "fictional-company" });
  return {
    quote,
    teamID: 21,
    lines: [
      {
        lineId: protocolKey,
        reference: {
          priceID: 31,
          priceVersion: 3,
          priceRevision: 2,
          priceDefinitionDigest: "a".repeat(64),
          capabilityID: 41,
          capabilityDefinitionDigest: "b".repeat(64),
          subjectType: "staff",
          subjectID: 11,
          responsibilitySources: {
            execution: { kind: "staff", id: 11, basisRef: "fictional-qualified" },
            undertaking: company(),
            contracting: company(),
            payee: company(),
            aftercare: company(),
            huaCommitment: company(),
          },
          adjustmentReason: "PRIVATE agreed fee basis" as string | null,
          collectionReason: null as string | null,
          collectionBeneficiary: null as null | { kind: string; id: number; basisRef: string },
        },
        cost: {
          currency: "CNY",
          unit: "per-action",
          scopeRevision: quote.lines[0].priceSnapshot.scopeRevision,
          completeness: "unknown",
          costVersion: null as number | null,
          definitionDigest: null as string | null,
          scenarioKey: null as string | null,
          unitCostMinor: null as number | null,
          lineCostMinor: null as number | null,
          missing: ["not-selected"],
        },
      },
    ],
  };
}
export function createQuoteV3Fixture() {
  const company = () => ({ kind: "company", basisRef: "fictional-company", duty: "Coordinate" });
  return {
    protocol: "quote-v3",
    action: "quote",
    expectedActorID: 7,
    caseID: 17,
    expectedCaseRevision: 2,
    operationKey: protocolKey,
    quote: {
      title: "Fictional new quote",
      scope: "Shanghai assistance",
      included: "Coordination",
      excluded: "Professional decisions",
      terms: "Changes require agreement",
      currency: "CNY",
      expiresAt: "2026-12-10T00:00:00Z",
      termsSource: { kind: "manual", note: "Fictional terms" },
      lines: [
        {
          clientLineKey: "first",
          label: "Fictional assistance",
          quantity: 2,
          productKey: "sh-arrival-assistance",
          actionCode: "arrival-coordination",
          unit: "per-action",
          priceID: 31,
          capabilityID: 41,
          serviceWindow: {
            city: "shanghai",
            language: "en",
            startsAt: "2026-12-11T01:00:00Z",
            endsAt: "2026-12-11T02:00:00Z",
          },
          fulfillment: "direct",
          responsibility: {
            execution: { kind: "staff", id: 11, basisRef: "fictional-qualified", duty: "Assist" },
            undertaking: company(),
            contracting: company(),
            payee: company(),
            aftercare: company(),
            huaCommitment: { ...company(), limitations: "No third-party outcomes guaranteed" },
          },
          paymentArrangement: {
            kind: "pay-hua",
            thirdPartyFeeNote: "No extra provider fee",
            depositNote: "No deposit",
            collection: null,
          },
          adjustment: null,
          conditionsAcknowledgement: null,
        },
      ],
    },
  };
}

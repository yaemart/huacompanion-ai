export function quoteV3ContractFixture() {
  const company = { kind: "company", name: "Fictional Hua", duty: "Coordinate" };
  return {
    id: 51,
    serviceCase: 17,
    revision: 2,
    lineFormat: 3,
    contractSchema: 3,
    title: "Fictional frozen quote",
    scope: "Shanghai assistance",
    included: "Coordination",
    excluded: "Professional decisions",
    terms: "Fictional changes require agreement",
    currency: "CNY",
    expiresAt: "2025-01-09T00:00:00.000Z",
    termsSource: { kind: "manual", note: "Fictional agreed terms" },
    termsRevision: "31f50bece1d1ed5fa928b78e450efcc9e5919c6baefc0471edf7c1eb0d2f7063",
    lines: [
      {
        lineId: "12345678-1234-4234-8234-123456789abc",
        label: "Fictional assistance",
        quantity: 2,
        unitMinor: 10000,
        productKey: "sh-arrival-assistance",
        actionCode: "arrival-coordination",
        unit: "per-action",
        serviceWindow: {
          city: "shanghai",
          language: "en",
          startsAt: "2025-01-10T01:00:00.000Z",
          endsAt: "2025-01-10T02:00:00.000Z",
        },
        fulfillment: "direct",
        priceSnapshot: {
          version: 3,
          baseMinor: 12000,
          unitMinor: 10000,
          currency: "CNY",
          unit: "per-action",
          priceMode: "fixed",
          priceConditions: null as string | null,
          taxNote: "Fictional tax treatment",
          validFrom: "2025-01-01T00:00:00.000Z",
          validUntil: "2025-02-01T00:00:00.000Z",
          scopeRevision: "8b092c07d2b59d738e45689fd6d68ba413190f630994a5d6fc4538fab4791c27",
          scopeSnapshot: {
            included: "Coordination",
            excluded: "Professional decisions",
            materialsPolicyRef: "No original documents",
            responseWindow: "Appointment only",
            overage: "Separate agreement",
            deliverables: "Written checklist",
          },
        },
        responsibilitySnapshot: {
          execution: { kind: "staff", name: "Fictional team", duty: "Assist" },
          undertaking: { ...company },
          contracting: { ...company },
          payee: { ...company },
          aftercare: { ...company },
          huaCommitment: { ...company, limitations: "No third-party outcome guaranteed" },
        },
        paymentArrangement: {
          kind: "pay-hua",
          thirdPartyFeeNote: "No additional provider fee",
          depositNote: "No deposit",
          collection: null as null | {
            beneficiary: { kind: string; name: string; duty: string };
            customerNote: string;
          },
        },
        adjustment: {
          baseMinor: 12000,
          unitMinor: 10000,
          customerNote: "Agreed fee reduction",
        } as null | { baseMinor: number; unitMinor: number; customerNote: string },
        conditionsAcknowledgement: null as string | null,
      },
    ],
    totalMinor: 20000,
    contractFingerprint: "69ff46a6b2c3489969748ffc359afe342ed976e62e3e5a32529ee06de739dc65",
  };
}

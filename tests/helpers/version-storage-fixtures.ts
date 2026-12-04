import { validateVersionDraft, type VersionKind } from "../../src/lib/catalog-pricing.ts";
export const versionDraft = (
  kind: VersionKind = "price",
  teamID = 1,
  staff = 2,
  capability = 3,
) => {
  const common = {
    productKey: "sh-arrival-assistance",
    actionCode: "arrival-checklist",
    teamID,
    currency: "CNY",
    unit: "per-action",
    validFrom: "2027-01-01T08:00:00.123+08:00",
    validUntil: "2027-02-01T00:00:00.456Z",
  };
  return validateVersionDraft(
    kind,
    kind === "price"
      ? {
          ...common,
          priceMode: "fixed",
          baseMinor: 10000,
          taxNote: "Fictional tax treatment",
          priceConditions: null,
          scopeSnapshot: {
            included: "Fictional checklist",
            excluded: "No outcome promise",
            materialsPolicyRef: "No material storage",
            responseWindow: "By appointment",
            overage: "No overtime included",
            deliverables: "Fictional coordination record",
          },
        }
      : {
          ...common,
          scopeRevision: "a".repeat(64),
          fulfillment: "direct",
          subjectType: "staff",
          subjectID: staff,
          capabilityID: capability,
          labor: Object.fromEntries(
            ["presale", "preparation", "travel-wait", "onsite", "aftercare"].map((k) => [
              k,
              { minutes: 1, hourlyMinor: 10000 },
            ]),
          ),
          expenses: Object.fromEntries(
            ["supplier", "transport", "acquisition", "other"].map((k) => [
              k,
              { kind: "amount", minor: 0, reason: null },
            ]),
          ),
        },
    false,
  );
};
export const versionRecord = (kind: VersionKind = "price") => ({
  owner: 2,
  version: 1,
  revision: 1,
  state: "draft",
  definition: versionDraft(kind),
  reviewedBy: null as number | null,
  reviewedAt: null as string | null,
  reviewReason: null as string | null,
  retireReason: null as string | null,
});

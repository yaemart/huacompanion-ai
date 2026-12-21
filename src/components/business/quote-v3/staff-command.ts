import { randomClientID } from "../../../lib/client-id";
import type { StaffFrozenContracts } from "../../../server/business/quote-v3-staff-read";
import type { CopyControls } from "./Editor";

export type QuoteActionProps = Pick<CopyControls, "locked" | "submit"> & {
  data: StaffFrozenContracts;
  quote: StaffFrozenContracts["quotes"][number];
  settled: (message: string) => void;
};

export function staffQuoteCommand(
  data: StaffFrozenContracts,
  quote: StaffFrozenContracts["quotes"][number],
  action: "submit-review" | "review" | "send",
) {
  return {
    protocol: "quote-v3",
    action,
    expectedActorID: data.actorID,
    caseID: data.caseID,
    expectedCaseRevision: data.caseRevision,
    quote: quote.id,
    expectedQuoteUpdatedAt: quote.updatedAt,
    operationKey: randomClientID(),
    ...(data.finance?.review?.quoteID === quote.id &&
      data.finance.review.target && {
        jointDigest: data.finance.review.target.jointDigest,
      }),
  };
}

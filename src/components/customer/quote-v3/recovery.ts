import { quoteConfirmationRecovery } from "../quote-confirm-recovery.ts";
import { quoteV3CustomerDraft, restoreQuoteV3CustomerDraft } from "./draft.ts";

const format3 = {
  draft: quoteV3CustomerDraft,
  restore: restoreQuoteV3CustomerDraft,
  async conflict(response: Response) {
    if (response.status !== 409) return false;
    const value: unknown = await response.json();
    return (
      !!value &&
      typeof value === "object" &&
      Object.keys(value).length === 1 &&
      "error" in value &&
      value.error === "Quote request could not be completed"
    );
  },
};
export type QuoteV3RecoveryProtocol = typeof format3;

export function createQuoteV3CustomerRecovery(
  options: Parameters<typeof quoteConfirmationRecovery>[0],
) {
  return quoteConfirmationRecovery(options, format3);
}

import { retainQuoteCustomer } from "../quote-confirm-draft.ts";
import { quoteV3CustomerStorageKey, restoreQuoteV3CustomerDraft } from "./draft.ts";

export function quoteV3PendingCoordinator(v1: string | null, v2: string | null) {
  if (v1 !== null && v2 !== null) return "blocked";
  if (v2 !== null) return "v2";
  return v1 !== null ? "v1" : "empty";
}

let failedCleanup: string | undefined;
// If the slot cannot be read across an account change, only an owner verified throughout may retain it.
let retainedOwner: number | null | undefined;
export function retainCustomerConfirmations(
  customerID: number | undefined,
  storage?: Pick<Storage, "getItem" | "removeItem"> & Partial<Pick<Storage, "setItem">>,
) {
  const legacyOK = retainQuoteCustomer(customerID, storage);
  try {
    const s = storage ?? window.sessionStorage;
    const raw = s.getItem(quoteV3CustomerStorageKey);
    const draft = restoreQuoteV3CustomerDraft(raw);
    if (
      raw !== null &&
      (raw === failedCleanup ||
        (draft &&
          (draft.customerID !== customerID ||
            (retainedOwner !== undefined && draft.customerID !== retainedOwner))))
    ) {
      failedCleanup = raw;
      if (s.getItem(quoteV3CustomerStorageKey) !== raw) return false;
      try {
        s.removeItem(quoteV3CustomerStorageKey);
      } finally {
        if (s.getItem(quoteV3CustomerStorageKey) === raw) {
          s.setItem?.(quoteV3CustomerStorageKey, "blocked");
        }
      }
      if (s.getItem(quoteV3CustomerStorageKey) !== null) return false;
    }
    failedCleanup = undefined;
    retainedOwner = undefined;
    return legacyOK;
  } catch {
    retainedOwner =
      retainedOwner === undefined || retainedOwner === customerID ? (customerID ?? null) : null;
    return false;
  }
}

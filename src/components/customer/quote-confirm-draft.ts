export type QuoteConfirmTarget = {
  customerID: number;
  caseID: number;
  quoteID: number;
  expectedQuoteUpdatedAt: string;
  track?: "legacy";
};
export type QuoteConfirmDraft = QuoteConfirmTarget & {
  key: string;
  body: string;
  binding: string;
  revision: number;
  state: "pending" | "unknown" | "conflict";
};
export const quoteConfirmStorageKey = "hua-customer-quote-confirm:v1";
const id = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 2147483647;
const fields = (v: unknown, keys: string[]): v is Record<string, unknown> =>
  !!v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  Object.keys(v).sort().join() === keys.sort().join();
const targetFields = ["customerID", "caseID", "quoteID", "expectedQuoteUpdatedAt"];
function validTarget(v: Record<string, unknown>) {
  const date = v.expectedQuoteUpdatedAt;
  return (
    id(v.customerID) &&
    id(v.caseID) &&
    id(v.quoteID) &&
    typeof date === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(date) &&
    Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString() === date
  );
}
const binding = (d: QuoteConfirmTarget & { key: string }) =>
  JSON.stringify([
    d.customerID,
    d.caseID,
    d.quoteID,
    d.expectedQuoteUpdatedAt,
    d.key,
    ...(d.track ? [d.track] : []),
  ]);
const body = (d: QuoteConfirmTarget & { key: string }) =>
  JSON.stringify({
    action: "confirm",
    quote: d.quoteID,
    key: d.key,
    expectedCustomerID: d.customerID,
    expectedQuoteUpdatedAt: d.expectedQuoteUpdatedAt,
    ...(d.track ? { confirmationTrack: d.track } : {}),
  });
export function quoteConfirmDraft(target: QuoteConfirmTarget, key: string): QuoteConfirmDraft {
  if (
    !fields(target, [...targetFields, ...(target.track !== undefined ? ["track"] : [])]) ||
    (target.track !== undefined && target.track !== "legacy") ||
    !validTarget(target) ||
    typeof key !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key)
  )
    throw Error("Invalid quote intent");
  return {
    ...target,
    key,
    body: body({ ...target, key }),
    binding: binding({ ...target, key }),
    revision: 0,
    state: "pending",
  };
}
export function restoreQuoteConfirmDraft(raw: string | null): QuoteConfirmDraft | undefined {
  try {
    if (!raw || raw.length > 2048) return;
    const d: unknown = JSON.parse(raw);
    if (
      !fields(d, [
        ...targetFields,
        "key",
        "body",
        "binding",
        "revision",
        "state",
        ...(d && typeof d === "object" && "track" in d ? ["track"] : []),
      ]) ||
      !validTarget(d) ||
      typeof d.revision !== "number" ||
      !Number.isSafeInteger(d.revision) ||
      d.revision < 0 ||
      typeof d.state !== "string" ||
      !["pending", "unknown", "conflict"].includes(d.state)
    )
      return;
    const expected = quoteConfirmDraft(
      {
        customerID: d.customerID as number,
        caseID: d.caseID as number,
        quoteID: d.quoteID as number,
        expectedQuoteUpdatedAt: d.expectedQuoteUpdatedAt as string,
        ...(d.track !== undefined ? { track: d.track as "legacy" } : {}),
      },
      d.key as string,
    );
    if (d.body !== expected.body || d.binding !== expected.binding) return;
    return {
      ...expected,
      revision: d.revision as number,
      state: d.state === "conflict" ? "conflict" : "unknown",
    };
  } catch {
    return;
  }
}
export function quoteConfirmReceipt(value: unknown, d: QuoteConfirmDraft): boolean {
  return (
    (fields(value, ["case", "quote"]) ||
      (fields(value, ["case", "quote", "duplicate"]) && value.duplicate === true)) &&
    value.case === d.caseID &&
    value.quote === d.quoteID
  );
}

export function quoteAnonymous(d: unknown): boolean {
  return (
    fields(d, ["authenticated", "available"]) &&
    d.authenticated === false &&
    typeof d.available === "boolean"
  );
}
let cleanupFailed = false;
export function retainQuoteCustomer(
  customerID: number | undefined,
  storage?: Pick<Storage, "getItem" | "removeItem"> & Partial<Pick<Storage, "setItem">>,
) {
  try {
    const s = storage ?? window.sessionStorage,
      raw = s.getItem(quoteConfirmStorageKey);
    const d = restoreQuoteConfirmDraft(raw);
    if (raw !== null && (cleanupFailed || (d && d.customerID !== customerID))) {
      if (s.getItem(quoteConfirmStorageKey) !== raw) return false;
      s.removeItem(quoteConfirmStorageKey);
      cleanupFailed = s.getItem(quoteConfirmStorageKey) !== null;
      if (cleanupFailed) s.setItem?.(quoteConfirmStorageKey, "blocked");
    } else if (raw === null) cleanupFailed = false;
    return !cleanupFailed;
  } catch {
    cleanupFailed = true;
    return false;
  }
}

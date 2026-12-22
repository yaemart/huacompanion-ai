import {
  quoteConfirmDraft,
  type QuoteConfirmDraft,
  type QuoteConfirmTarget,
} from "../quote-confirm-draft.ts";

export const quoteV3CustomerStorageKey = "hua-customer-quote-confirm:v2";
export type QuoteV3CustomerTarget = QuoteConfirmTarget & {
  expectedQuoteFingerprint: string;
  sessionBinding: string;
  joint?: { jointDigest: string; envelopeDigest: string };
};
export type QuoteV3CustomerDraft = QuoteConfirmDraft &
  QuoteV3CustomerTarget & {
    confirmationVersion: 2 | 3;
  };

export function quoteV3CustomerDraft(
  target: QuoteV3CustomerTarget,
  key: string,
): QuoteV3CustomerDraft {
  const { expectedQuoteFingerprint, sessionBinding, joint, ...common } = target;
  const base = quoteConfirmDraft(common, key);
  if (
    typeof sessionBinding !== "string" ||
    !/^[a-f0-9]{64}$/.test(sessionBinding) ||
    typeof expectedQuoteFingerprint !== "string" ||
    !/^[a-f0-9]{64}$/.test(expectedQuoteFingerprint) ||
    common.expectedQuoteUpdatedAt.startsWith("0000-")
  )
    throw Error("Invalid frozen quote");
  if (
    joint !== undefined &&
    (!joint ||
      common.track ||
      Object.keys(joint).sort().join() !== "envelopeDigest,jointDigest" ||
      ![joint.jointDigest, joint.envelopeDigest].every(
        (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v),
      ))
  )
    throw Error("Invalid payment plan");
  const confirmationVersion = joint ? 3 : 2;
  const body = JSON.stringify({
    action: "confirm",
    confirmationVersion,
    ...(joint && {
      jointDigest: joint.jointDigest,
      envelopeDigest: joint.envelopeDigest,
      agree: true,
    }),
    expectedCustomerID: base.customerID,
    quote: base.quoteID,
    key,
    expectedQuoteUpdatedAt: base.expectedQuoteUpdatedAt,
    expectedQuoteFingerprint,
    ...(base.track && { confirmationTrack: base.track }),
  });
  return {
    ...base,
    sessionBinding,
    expectedQuoteFingerprint,
    confirmationVersion,
    ...(joint && { joint }),
    body,
    binding: JSON.stringify([base.caseID, sessionBinding, body]),
  };
}

export function restoreQuoteV3CustomerDraft(raw: string | null): QuoteV3CustomerDraft | undefined {
  try {
    if (!raw || raw.length > 8192) return;
    const { confirmationVersion, key, body, binding, state, revision, ...target } = JSON.parse(raw);
    if (
      confirmationVersion !== (target.joint ? 3 : 2) ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      !["pending", "unknown", "conflict"].includes(state)
    )
      return;
    const original = quoteV3CustomerDraft(target, key);
    if (body !== original.body || binding !== original.binding) return;
    return { ...original, body, revision, state: state === "conflict" ? "conflict" : "unknown" };
  } catch {
    return;
  }
}

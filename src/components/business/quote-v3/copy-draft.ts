import { randomClientID } from "../../../lib/client-id.ts";
import { quoteLocalTime } from "../../../lib/quote-time.ts";
import type { QuoteV3FrozenLine, QuoteV3Public } from "../../../lib/quote-v3-types.ts";

function newCopyLine(line: QuoteV3FrozenLine) {
  return {
    key: randomClientID(),
    label: line.label,
    quantity: String(line.quantity),
    productKey: line.productKey,
    actionCode: line.actionCode,
    unit: line.unit,
    language: line.serviceWindow.language,
    startsAt: quoteLocalTime(line.serviceWindow.startsAt, true),
    endsAt: quoteLocalTime(line.serviceWindow.endsAt, true),
    fulfillment: line.fulfillment,
  };
}

export function newCopyDraft(q: QuoteV3Public & { updatedAt: string }) {
  const { title, scope, included, excluded, terms, currency } = q;
  return {
    title,
    scope,
    included,
    excluded,
    terms,
    currency,
    expiresAt: quoteLocalTime(q.expiresAt, true),
    termsNote: q.termsSource.kind === "manual" ? q.termsSource.note : "",
    source: { baseQuoteID: q.id, sourceUpdatedAt: q.updatedAt },
    lines: q.lines.map(newCopyLine),
  };
}
export type CopyLine = ReturnType<typeof newCopyLine>;
export type CopyDraft = ReturnType<typeof newCopyDraft>;
export type CopyWork = { binding: string; draft: CopyDraft };

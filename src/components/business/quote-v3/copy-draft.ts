import type { Pricing } from "./copy-pricing.ts";
import type { Agreement, Choice, Directory } from "./copy-agreement.ts";
import { randomClientID } from "../../../lib/client-id.ts";
import { quoteLocalTime } from "../../../lib/quote-time.ts";
import type { QuoteV3FrozenLine, QuoteV3Public } from "../../../lib/quote-v3-types.ts";

export type CopyLine = {
  payment?: import("../../finance/draft.ts").Row;
  agreement?: Agreement;
  query?: string;
  checked?: { seq: number; choices: Choice[]; priceID: number | null };
  pricing?: Pricing;
  requireSelectedCost?: boolean;
  key: string;
  label: string;
  quantity: string;
  productKey: QuoteV3FrozenLine["productKey"] | "";
  actionCode: string;
  unit: QuoteV3FrozenLine["unit"] | "";
  language: QuoteV3FrozenLine["serviceWindow"]["language"] | "";
  startsAt: string;
  endsAt: string;
  fulfillment: QuoteV3FrozenLine["fulfillment"] | "";
};

export function newCopyLine(line?: QuoteV3FrozenLine): CopyLine {
  return {
    key: randomClientID(),
    label: line?.label ?? "",
    quantity: String(line?.quantity ?? 1),
    productKey: line?.productKey ?? "",
    actionCode: line?.actionCode ?? "",
    unit: line?.unit ?? "",
    language: line?.serviceWindow.language ?? "",
    startsAt: line ? quoteLocalTime(line.serviceWindow.startsAt, true) : "",
    endsAt: line ? quoteLocalTime(line.serviceWindow.endsAt, true) : "",
    fulfillment: line?.fulfillment ?? "",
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
export type CopyDraft = Omit<ReturnType<typeof newCopyDraft>, "source"> & {
  source?: ReturnType<typeof newCopyDraft>["source"];
  read?: { seq: number; directory: Directory | null };
};
export type CopyWork = { binding: string; draft: CopyDraft };

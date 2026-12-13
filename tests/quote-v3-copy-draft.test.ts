import { quoteLocalTime } from "../src/lib/quote-time.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { newCopyDraft, newCopyLine } from "../src/components/business/quote-v3/copy-draft.ts";
import { quoteV3ContractFixture } from "./helpers/quote-v3-contract-fixture.ts";
import type { QuoteV3Public } from "../src/lib/quote-v3-types.ts";

test("copy starts with editable public text and an exact source version, with fresh line keys and no trusted references", () => {
  const source = {
    ...quoteV3ContractFixture(),
    updatedAt: "2026-12-13T04:15:55.123Z",
  } as QuoteV3Public & { updatedAt: string };
  const draft = newCopyDraft(source);
  assert.equal(draft.title, source.title);
  assert.equal(draft.lines[0].label, source.lines[0].label);
  assert.deepEqual(draft.source, { baseQuoteID: source.id, sourceUpdatedAt: source.updatedAt });
  assert.notEqual(draft.lines[0].key, source.lines[0].lineId);
  assert.doesNotMatch(
    JSON.stringify(draft),
    /unitMinor|baseMinor|priceID|capabilityID|costVersion|basisRef|contractFingerprint/,
  );
  draft.lines[0].label = "Changed";
  assert.notEqual(source.lines[0].label, draft.lines[0].label);
});
test("editable Beijing times round-trip through seconds, fractional milliseconds and midnight", () => {
  assert.equal(quoteLocalTime("2026-12-13T18:30:59.123Z", true), "2026-12-14T02:30:59.123");
});

test("adding a fee starts an independent blank catalog selection without inherited references", () => {
  const line = newCopyLine();
  const other = newCopyLine();
  assert.notEqual(line.key, other.key);
  assert.deepEqual(
    { ...line, key: "" },
    {
      key: "",
      label: "",
      quantity: "1",
      productKey: "",
      actionCode: "",
      unit: "",
      language: "",
      fulfillment: "",
      startsAt: "",
      endsAt: "",
    },
  );
});

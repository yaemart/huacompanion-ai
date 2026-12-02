import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadPortalModule } from "./helpers/portal-memory.ts";
import * as protocol from "../src/components/customer/quote-confirm-draft.ts";
const key = "11111111-1111-4111-8111-111111111111";
const target = {
  customerID: 4,
  caseID: 8,
  quoteID: 12,
  expectedQuoteUpdatedAt: "2026-12-03T00:00:00.000Z",
};
const quote = {
  id: 12,
  status: "sent",
  updatedAt: target.expectedQuoteUpdatedAt,
  expiresAt: "2099-01-01T00:00:00.000Z",
  currency: "CNY",
  totalMinor: 100,
  lines: [{ label: "Help", quantity: 1, unitMinor: 100 }],
};
const serviceCase = { id: 8, latestQuote: 12, capabilities: { view: true, confirmQuote: true } };
const fromComponent = createRequire(
  new URL("../src/components/customer/QuoteConfirm.tsx", import.meta.url),
);
const load = () =>
  loadPortalModule("src/components/customer/QuoteConfirm.tsx", (id) =>
    fromComponent(id.startsWith(".") && !id.endsWith(".ts") ? id + ".ts" : id),
  );
test("confirmation eligibility checks capability, exact latest ID, amounts, expiry and canonical version", () => {
  const { quoteConfirmable } = load();
  assert.deepEqual(quoteConfirmable(4, serviceCase, quote), target);
  for (const patch of [
    { id: "12" },
    { status: "accepted" },
    { totalMinor: 101 },
    { currency: "JPY" },
    { expiresAt: "2000-01-01" },
    { updatedAt: "2026-12-03" },
  ])
    assert.equal(quoteConfirmable(4, serviceCase, { ...quote, ...patch }), undefined);
  for (const patch of [
    { latestQuote: 13 },
    { latestQuote: "12" },
    { capabilities: { view: true, confirmQuote: false } },
    { capabilities: { view: false, confirmQuote: true } },
  ])
    assert.equal(quoteConfirmable(4, { ...serviceCase, ...patch }, quote), undefined);
});
test("SSR confirmation is unchecked and frozen before native identity/storage validation", () => {
  const { QuoteConfirm } = load();
  const html = renderToStaticMarkup(
    createElement(QuoteConfirm, {
      customerID: 4,
      serviceCase,
      quote,
      locale: "en",
      control: { locked: true, start() {} },
    }),
  );
  assert.match(html, /type="checkbox"/);
  assert.match(html, /disabled=""/);
  assert.doesNotMatch(html, /checked=""|sessionStorage|expectedCustomerID/);
  const readonly = renderToStaticMarkup(
    createElement(QuoteConfirm, {
      customerID: 4,
      serviceCase: { ...serviceCase, capabilities: { view: true, confirmQuote: false } },
      quote,
      locale: "en",
      control: {
        locked: false,
        start() {
          throw Error("must not write");
        },
      },
    }),
  );
  assert.doesNotMatch(readonly, /<(button|input)/);
});
test("native session cleanup retains same customer and damaged slots, clears foreign valid drafts", () => {
  const m = protocol as typeof protocol & {
    retainQuoteCustomer: (id: number | undefined, s: Storage) => void;
  };
  let raw: string | null = JSON.stringify(protocol.quoteConfirmDraft(target, key));
  let removed = 0;
  const storage = {
    getItem: () => raw,
    removeItem: () => {
      removed++;
      raw = null;
    },
  } as unknown as Storage;
  m.retainQuoteCustomer(4, storage);
  assert.equal(removed, 0);
  m.retainQuoteCustomer(7, storage);
  assert.equal(raw, null);
  raw = "corrupt";
  m.retainQuoteCustomer(undefined, storage);
  assert.equal(raw, "corrupt");
  raw = JSON.stringify(protocol.quoteConfirmDraft(target, key));
  m.retainQuoteCustomer(undefined, storage);
  assert.equal(raw, null);
});
test("cleanup cannot remove a later record installed between read and remove", () => {
  const m = protocol as typeof protocol & {
    retainQuoteCustomer: (id: number | undefined, s: Storage) => void;
  };
  const first = JSON.stringify(protocol.quoteConfirmDraft(target, key));
  const later = JSON.stringify(protocol.quoteConfirmDraft({ ...target, customerID: 7 }, key));
  let reads = 0,
    removed = false;
  m.retainQuoteCustomer(undefined, {
    getItem: () => (++reads === 1 ? first : later),
    removeItem: () => {
      removed = true;
    },
  } as unknown as Storage);
  assert.equal(removed, false);
});
test("blocked recovery gives a contact remedy even before identity verification succeeds", () => {
  let calls = 0;
  const fake = {
    useState: () => [
      calls++ === 0 ? { busy: false, blocked: true, locked: true, state: "unknown" } : false,
      () => {},
    ],
    useRef: (value: unknown) => ({ current: value }),
    useCallback: (f: unknown) => f,
    useEffect() {},
  };
  const mod = loadPortalModule("src/components/customer/QuoteConfirm.tsx", (id) =>
    id === "react"
      ? fake
      : fromComponent(id.startsWith(".") && !id.endsWith(".ts") ? id + ".ts" : id),
  );
  const control = mod.useQuoteConfirmation(
    4,
    () => {},
    () => {},
  );
  const html = renderToStaticMarkup(control.panel("en"));
  assert.match(html, /button disabled=""/);
  assert.match(html, /Recovery unavailable. Contact our team./);
  assert.doesNotMatch(html, /Checking prior confirmation/);
});

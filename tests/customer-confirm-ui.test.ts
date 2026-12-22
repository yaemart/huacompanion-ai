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
  expiresAt: new Date(Date.now() + 86400000).toISOString(),
  title: "Arrival help",
  scope: "Two hours",
  included: "Accompaniment",
  excluded: "Approval result",
  terms: "Agreed cancellation",
  revision: 1,
  currency: "CNY",
  totalMinor: 100,
  lines: [{ label: "Help", quantity: 1, unitMinor: 100 }],
};
const serviceCase = {
  stage: "awaiting-confirmation",
  id: 8,
  latestQuote: 12,
  capabilities: { view: true, confirmQuote: true },
};
const fromComponent = createRequire(
  new URL("../src/components/customer/QuoteConfirm.tsx", import.meta.url),
);
const load = () =>
  loadPortalModule("src/components/customer/QuoteConfirm.tsx", (id) =>
    fromComponent(id.startsWith(".") && !id.endsWith(".ts") ? id + ".ts" : id),
  );
test("old native and legacy confirmation both refuse format3", () => {
  const { quoteConfirmable } = load();
  const q = { ...quote, lineFormat: 3 };
  assert.equal(quoteConfirmable(4, serviceCase, q), undefined);
  assert.equal(quoteConfirmable(4, serviceCase, q, "legacy"), undefined);
});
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
for (const patch of [
  { expiresAt: "2099-02-30T00:00:00.000Z" },
  { revision: null },
  { revision: 0 },
  { revision: "1" },
  { revision: 1.5 },
  ...["title", "scope", "included", "excluded", "terms"].map((k) => ({ [k]: null })),
  { terms: " " },
])
  test(`unreadable quote cannot request agreement: ${JSON.stringify(patch)}`, () => {
    assert.equal(load().quoteConfirmable(4, serviceCase, { ...quote, ...patch }), undefined);
  });
for (const stage of ["paused", "accepted", "completed"])
  test(`case stage ${stage} cannot offer confirmation`, () => {
    assert.equal(load().quoteConfirmable(4, { ...serviceCase, stage }, quote), undefined);
  });
test("a null published quote row is a read error, not a portal crash", () => {
  let state = 0;
  const react = {
    useState: (initial: unknown) => [state++ === 1 ? serviceCase.id : initial, () => {}],
    useCallback: (f: unknown) => f,
    useEffect() {},
  };
  const mod = loadPortalModule("src/components/customer/ScopedPortal.tsx", (id) =>
    id === "react"
      ? react
      : id === "./QuoteConfirm"
        ? { useQuoteConfirmation: () => ({ panel: () => null }), QuoteConfirm: () => null }
        : id === "./CustomerFunds"
          ? { FundsBoundary: ({ children }: { children: unknown }) => children }
          : id === "./QuoteRead" || id === "./CustomerDelivery"
            ? { default: () => null }
            : fromComponent(id.startsWith(".") && !id.endsWith(".ts") ? id + ".ts" : id),
  );
  const tree = mod.default({ customerID: 4, locale: "en", onExpired() {} });
  const cases = tree.props.children.find((n: { props?: { url?: string } }) =>
    n?.props?.url?.includes("resource=cases"),
  );
  const boundary = cases.props.render(serviceCase);
  assert.equal(boundary.props.enabled, false);
  const quotes = boundary.props.children.props.children.at(-1);
  const html = renderToStaticMarkup(quotes.props.render(null));
  assert.match(html, /role="alert"/);
  assert.doesNotMatch(html, /<(button|input)/);
});
test("failed explicit cleanup remains quarantined for the same customer until clear is verified", () => {
  const m = protocol as typeof protocol & {
    retainQuoteCustomer: (id: number | undefined, s: Storage) => boolean;
  };
  let raw: string | null = JSON.stringify(protocol.quoteConfirmDraft(target, key));
  const s = {
    getItem: () => raw,
    removeItem() {},
    setItem: (_k: string, v: string) => {
      raw = v;
    },
  } as unknown as Storage;
  assert.equal(m.retainQuoteCustomer(undefined, s), false);
  assert.equal(m.retainQuoteCustomer(4, s), false);
  raw = null;
  assert.equal(m.retainQuoteCustomer(4, s), true);
});
test("missing original target refreshes scoped reads without expiring the signed-in parent", async () => {
  let expired = 0,
    reloads = 0;
  const react = {
    useRef: (value: unknown) => ({ current: value }),
    useState: () => [undefined, () => {}],
    useCallback: (f: unknown) => f,
    useEffect: (f: () => unknown) => {
      f();
    },
  };
  const mod = loadPortalModule("src/components/customer/QuoteConfirm.tsx", (id) =>
    id === "react"
      ? react
      : id.includes("quote-v3/recovery")
        ? {
            createQuoteV3CustomerRecovery: (o: { unavailable: (id: number) => void }) => ({
              check: async () => {
                o.unavailable(8);
                return false;
              },
              snapshot: () => ({ locked: true, busy: false, blocked: false, state: "unknown" }),
              dispose() {},
            }),
          }
        : fromComponent(id.startsWith(".") && !id.endsWith(".ts") ? id + ".ts" : id),
  );
  mod.useQuoteConfirmation(
    4,
    () => expired++,
    () => reloads++,
  );
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(expired, 0);
  assert.equal(reloads, 1);
});
for (const intent of ["unknown", "conflict", "empty"] as const)
  test(`parent busy disables and fences captured recovery handlers: ${intent}`, async () => {
    let cursor = 0,
      first = true,
      retry = 0,
      review = 0,
      checks = 0;
    const refs: { current: unknown }[] = [],
      states: unknown[] = [];
    const snapshot = () => ({
      locked: true,
      busy: false,
      blocked: false,
      state: intent,
      ...(intent === "empty" ? {} : { draft: { ...target, state: intent } }),
    });
    const fake = {
      useRef(value: unknown) {
        return (refs[cursor++] ??= { current: value });
      },
      useState(value: unknown) {
        const i = cursor++;
        if (first) states[i] = value;
        return [
          states[i],
          (v: unknown) => {
            states[i] = v;
          },
        ];
      },
      useCallback: (f: unknown) => f,
      useEffect(f: () => void) {
        if (first) f();
      },
    };
    const mod = loadPortalModule("src/components/customer/QuoteConfirm.tsx", (id) =>
      id === "react"
        ? fake
        : id.includes("quote-v3/recovery")
          ? {
              createQuoteV3CustomerRecovery: () => ({
                check: async () => {
                  checks++;
                  return true;
                },
                snapshot,
                retry: async () => {
                  retry++;
                  return false;
                },
                reviewConflict: () => {
                  review++;
                  return true;
                },
                dispose() {},
              }),
            }
          : fromComponent(id.startsWith(".") && !id.endsWith(".ts") ? id + ".ts" : id),
    );
    const render = (busy: boolean) => {
      cursor = 0;
      const value = mod.useQuoteConfirmation(
        4,
        () => {},
        () => {},
        "legacy",
        busy,
      );
      first = false;
      return value;
    };
    render(false);
    await Promise.resolve();
    const open = render(false);
    const buttons = (panel: ReturnType<typeof createElement>) =>
      (
        panel.props as {
          children: { type?: string; props?: { disabled?: boolean; onClick(): void } }[];
        }
      ).children.filter((n) => n?.type === "button");
    const captured = buttons(open.panel("en"));
    assert.ok(captured.length);
    const before = checks;
    const busy = render(true);
    assert.equal(busy.locked, true);
    for (const b of buttons(busy.panel("en"))) assert.equal(b.props?.disabled, true);
    for (const b of captured) b.props?.onClick();
    await Promise.resolve();
    assert.equal(retry, 0);
    assert.equal(review, 0);
    assert.equal(checks, before);
  });

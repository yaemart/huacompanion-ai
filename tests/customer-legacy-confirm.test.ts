import assert from "node:assert/strict";
import test from "node:test";
import {
  quoteConfirmDraft,
  restoreQuoteConfirmDraft,
  quoteConfirmStorageKey,
} from "../src/components/customer/quote-confirm-draft.ts";
import { quoteConfirmationRecovery } from "../src/components/customer/quote-confirm-recovery.ts";
const key = "11111111-1111-4111-8111-111111111111";
const base = {
  customerID: 4,
  caseID: 8,
  quoteID: 12,
  expectedQuoteUpdatedAt: "2026-12-03T00:00:00.000Z",
};
const target = { ...base, track: "legacy" as const };
function harness() {
  const slots = new Map<string, string>();
  const calls: { url: string; body?: string }[] = [];
  let identity: unknown = { available: true, email: "A", customerID: 4, track: "legacy" };
  let cases: unknown[] = [{ id: 8, quotes: [{ id: 12 }] }];
  let response = () => Promise.resolve(new Response("{}", { status: 503 }));
  const make = (track: "legacy" | "v1" = "legacy") =>
    quoteConfirmationRecovery({
      customerID: 4,
      track: track === "legacy" ? "legacy" : undefined,
      storage: {
        getItem: (k: string) => slots.get(k) ?? null,
        setItem: (k: string, v: string) => {
          slots.set(k, v);
        },
        removeItem: (k: string) => {
          slots.delete(k);
        },
      },
      request: async (url: string, init?: RequestInit) => {
        calls.push({ url, body: init?.body as string | undefined });
        return init?.method === "POST"
          ? response()
          : url.startsWith("/api/customer?")
            ? Response.json(identity)
            : Response.json({ cases });
      },
    } as Parameters<typeof quoteConfirmationRecovery>[0]);
  return {
    slots,
    calls,
    make,
    identity: (v: unknown) => {
      identity = v;
    },
    cases: (v: unknown[]) => {
      cases = v;
    },
    post: (v: typeof response) => {
      response = v;
    },
  };
}
test("legacy draft has explicit six-field wire and an independent binding while v1 stays five-field", () => {
  const d = quoteConfirmDraft(target, key),
    v1 = quoteConfirmDraft(base, key);
  assert.equal(JSON.parse(d.body).confirmationTrack, "legacy");
  assert.equal(Object.keys(JSON.parse(d.body)).length, 6);
  assert.notEqual(d.binding, v1.binding);
  assert.equal(Object.keys(JSON.parse(v1.body)).length, 5);
  assert.equal(restoreQuoteConfirmDraft(JSON.stringify(d))?.body, d.body);
  assert.equal(restoreQuoteConfirmDraft(JSON.stringify(v1))?.body, v1.body);
  for (const patch of [
    { track: "v1" },
    { track: undefined },
    { body: v1.body },
    { binding: v1.binding },
  ])
    assert.equal(restoreQuoteConfirmDraft(JSON.stringify({ ...d, ...patch })), undefined);
});
test("legacy lost response reload retries the same six-field body and key only after original scope", async () => {
  const h = harness();
  h.post(async () => {
    throw Error("MOCK lost response");
  });
  const a = h.make();
  await a.start(target, true);
  const first = JSON.parse(h.slots.get(quoteConfirmStorageKey)!);
  assert.equal(first.state, "unknown");
  a.dispose();
  const b = h.make();
  assert.equal(await b.check(), true);
  h.post(async () => Response.json({ case: 8, quote: 12, duplicate: true }));
  assert.equal(await b.retry(), true);
  const posts = h.calls.filter((c) => c.body);
  assert.equal(posts.length, 2);
  assert.equal(posts[0].body, posts[1].body);
  assert.equal(posts[0].body, first.body);
  assert.equal(h.slots.size, 0);
  assert.ok(h.calls.some((c) => c.url === "/api/business/customer?expectedCustomerID=4"));
});
test("legacy original target revoked stays hidden and frozen without replacing its key", async () => {
  const h = harness(),
    a = h.make();
  await a.start(target, true);
  const original = JSON.parse(h.slots.get(quoteConfirmStorageKey)!);
  h.cases([]);
  assert.equal(await a.retry(), false);
  assert.equal(a.snapshot().draft, undefined);
  assert.equal(a.snapshot().locked, true);
  const retained = JSON.parse(h.slots.get(quoteConfirmStorageKey)!);
  assert.equal(retained.body, original.body);
  assert.equal(retained.key, original.key);
  assert.equal(h.calls.filter((c) => c.body).length, 1);
});
for (const track of [undefined, "legacy"] as const)
  test(`foreign track slot cannot be reinterpreted by ${track ?? "v1"} engine`, async () => {
    const h = harness();
    const d = quoteConfirmDraft(track ? base : target, key);
    const raw = JSON.stringify(d);
    h.slots.set(quoteConfirmStorageKey, raw);
    const a = h.make(track ?? "v1");
    assert.equal(await a.retry(), false);
    assert.equal(a.snapshot().draft, undefined);
    assert.equal(a.snapshot().locked, true);
    assert.equal(h.slots.get(quoteConfirmStorageKey), raw);
    assert.equal(h.calls.filter((c) => c.body).length, 0);
  });
for (const identity of [
  { authenticated: true, customerID: 4, track: "v1", email: "A" },
  { authenticated: true, customerID: 7, track: "legacy", email: "B" },
  { authenticated: false, customerID: 4, track: "legacy", email: "A" },
])
  test(`legacy native mismatch cannot post or disclose stored body: ${JSON.stringify(identity)}`, async () => {
    const h = harness();
    const d = quoteConfirmDraft(target, key);
    h.slots.set(quoteConfirmStorageKey, JSON.stringify(d));
    h.identity(identity);
    const a = h.make();
    assert.equal(await a.retry(), false);
    assert.equal(a.snapshot().draft, undefined);
    assert.ok(h.slots.has(quoteConfirmStorageKey));
    assert.equal(h.calls.filter((c) => c.body).length, 0);
  });
test("legacy eligible quote binds real version and explicit track through shared row guard", async () => {
  const { createRequire } = await import("node:module");
  const { loadPortalModule } = await import("./helpers/portal-memory.ts");
  const request = createRequire(
    new URL("../src/components/customer/QuoteConfirm.tsx", import.meta.url),
  );
  const m = loadPortalModule("src/components/customer/QuoteConfirm.tsx", (id) =>
    request(id.startsWith(".") && !id.endsWith(".ts") ? id + ".ts" : id),
  );
  const c = {
    id: 8,
    stage: "awaiting-confirmation",
    latestQuote: 12,
    capabilities: { view: true, confirmQuote: true },
  };
  const q = {
    id: 12,
    revision: 1,
    status: "sent",
    title: "Public",
    scope: "Help",
    included: "Help",
    excluded: "Results",
    terms: "Rules",
    currency: "CNY",
    lines: [{ label: "Help", quantity: 1, unitMinor: 100 }],
    totalMinor: 100,
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    updatedAt: base.expectedQuoteUpdatedAt,
  };
  assert.deepEqual(m.quoteConfirmable(4, c, q, "legacy"), target);
  assert.equal(m.quoteConfirmable(4, c, { ...q, updatedAt: undefined }, "legacy"), undefined);
  assert.deepEqual(m.quoteConfirmable(4, c, q), base);
});
test("current native track refusal withdraws parent even if storage becomes unreadable", async () => {
  let raw: string | null = JSON.stringify(quoteConfirmDraft(target, key));
  let denied = false,
    withdrawn = 0;
  const a = quoteConfirmationRecovery({
    customerID: 4,
    track: "legacy",
    storage: {
      getItem: (k) => {
        if (denied) throw Error("MOCK unreadable");
        return k === quoteConfirmStorageKey ? raw : null;
      },
      setItem: (_k, value) => {
        raw = value;
      },
      removeItem: () => {
        raw = null;
      },
    },
    request: async () => {
      denied = true;
      return Response.json({ authenticated: true, customerID: 4, track: "v1", email: "A" });
    },
    invalid: () => {
      withdrawn++;
    },
  });
  await a.retry();
  assert.equal(withdrawn, 1);
  assert.ok(raw);
  assert.equal(a.snapshot().draft, undefined);
});
test("legacy shared controller SSR cannot read storage, pre-agree or write", async () => {
  const { createRequire } = await import("node:module");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { loadPortalModule } = await import("./helpers/portal-memory.ts");
  const request = createRequire(
    new URL("../src/components/customer/LegacyConfirmation.tsx", import.meta.url),
  );
  const dependency = (id: string) =>
    request(id.startsWith(".") && !id.endsWith(".ts") ? id + ".ts" : id);
  const confirm = loadPortalModule("src/components/customer/QuoteConfirm.tsx", dependency);
  const m = loadPortalModule("src/components/customer/LegacyConfirmation.tsx", (id) =>
    id === "./QuoteConfirm" ? confirm : dependency(id),
  );
  const render = (confirmationBlocked?: boolean) =>
    renderToStaticMarkup(
      createElement(
        m.LegacyConfirmation,
        { customerID: 4, locale: "en", onExpired() {}, reload() {} },
        createElement(m.LegacyQuoteConfirm, {
          customerID: 4,
          locale: "en",
          serviceCase: {
            id: 8,
            stage: "awaiting-confirmation",
            latestQuote: 12,
            confirmationBlocked,
          },
          quote: {
            id: 12,
            revision: 1,
            status: "sent",
            title: "Help",
            scope: "Help",
            included: "Help",
            excluded: "Result",
            terms: "Rules",
            currency: "CNY",
            lines: [{ label: "Help", quantity: 1, unitMinor: 100 }],
            totalMinor: 100,
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
            updatedAt: base.expectedQuoteUpdatedAt,
          },
        }),
      ),
    );
  const html = render();
  const blocked = render(true);
  assert.doesNotMatch(blocked, /type="checkbox"|<fieldset/);
  assert.match(blocked, /Quote confirmation recovery/);
  assert.match(html, /type="checkbox"/);
  assert.match(html, /disabled=""/);
  assert.doesNotMatch(html, /checked=""|confirmationTrack|expectedCustomerID|sessionStorage/);
});
test("legacy parent busy state freezes the shared confirmation control", async () => {
  const { createRequire } = await import("node:module");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { loadPortalModule } = await import("./helpers/portal-memory.ts");
  const request = createRequire(
    new URL("../src/components/customer/LegacyConfirmation.tsx", import.meta.url),
  );
  const native = (id: string) =>
    request(id.startsWith(".") && !id.endsWith(".ts") ? id + ".ts" : id);
  const row = loadPortalModule("src/components/customer/QuoteConfirm.tsx", native);
  const m = loadPortalModule("src/components/customer/LegacyConfirmation.tsx", (id) =>
    id === "./QuoteConfirm"
      ? {
          QuoteConfirm: row.QuoteConfirm,
          useQuoteConfirmation: (
            _id: number,
            _expire: unknown,
            _reload: unknown,
            track: string,
            busy: boolean,
          ) => {
            assert.equal(track, "legacy");
            return { locked: busy, start() {}, panel: () => null };
          },
        }
      : native(id),
  );
  for (const busy of [false, true]) {
    const html = renderToStaticMarkup(
      createElement(
        m.LegacyConfirmation,
        { customerID: 4, locale: "en", busy, onExpired() {}, reload() {} },
        createElement(m.LegacyQuoteConfirm, {
          customerID: 4,
          locale: "en",
          serviceCase: { id: 8, stage: "awaiting-confirmation", latestQuote: 12 },
          quote: {
            id: 12,
            revision: 1,
            status: "sent",
            title: "Help",
            scope: "Help",
            included: "Help",
            excluded: "Result",
            terms: "Rules",
            currency: "CNY",
            lines: [{ label: "Help", quantity: 1, unitMinor: 100 }],
            totalMinor: 100,
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
            updatedAt: base.expectedQuoteUpdatedAt,
          },
        }),
      ),
    );
    assert.equal(html.includes('<fieldset disabled="">'), busy);
  }
});

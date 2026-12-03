import assert from "node:assert/strict";
import test from "node:test";
import { portalMemory, portalTick } from "./helpers/portal-memory.ts";
import {
  quoteConfirmDraft,
  quoteConfirmStorageKey,
} from "../src/components/customer/quote-confirm-draft.ts";
const key = "11111111-1111-4111-8111-111111111111";
const seed = () =>
  JSON.stringify(
    quoteConfirmDraft(
      { customerID: 1, caseID: 8, quoteID: 12, expectedQuoteUpdatedAt: "2026-12-03T00:00:00.000Z" },
      key,
    ),
  );
function setup() {
  const h = portalMemory(),
    slots = new Map<string, string>();
  Object.defineProperty(window, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => slots.get(k) ?? null,
      setItem: (k: string, v: string) => slots.set(k, v),
      removeItem: (k: string) => slots.delete(k),
    },
  });
  const scope = () => [...h.nodes(h.render())].find((n) => n.props?.onExpired)?.props.onExpired;
  return { ...h, slots, scope };
}
for (const status of [401, 404])
  test(`late former session ${status} cannot erase A-B-A current customer draft`, async () => {
    const h = setup();
    let id = 1;
    globalThis.fetch = async () =>
      Response.json({ authenticated: true, email: "Customer" + id, customerID: id, track: "v1" });
    h.start();
    await portalTick();
    const former = h.scope();
    assert.equal(typeof former, "function");
    id = 2;
    h.listeners.focus();
    await portalTick();
    id = 1;
    h.listeners.focus();
    await portalTick();
    h.slots.set(quoteConfirmStorageKey, seed());
    former(status);
    assert.ok(h.find("button", "Sign out"));
    assert.equal(h.slots.get(quoteConfirmStorageKey), seed());
  });
test("current target404 withdraws body but retains key; current identity401 clears it", async () => {
  const h = setup();
  globalThis.fetch = async () =>
    Response.json({ authenticated: true, email: "Customer1", customerID: 1, track: "v1" });
  h.start();
  await portalTick();
  h.slots.set(quoteConfirmStorageKey, seed());
  h.scope()(404);
  assert.equal(h.find("button", "Sign out"), undefined);
  assert.equal(h.slots.get(quoteConfirmStorageKey), seed());
  h.listeners.focus();
  await portalTick();
  h.scope()(401);
  assert.equal(h.slots.size, 0);
  assert.equal(h.find("button", "Sign out"), undefined);
});
for (const invalid of [
  {},
  { email: "Customer1", customerID: 1, track: "v1" },
  { authenticated: "true" },
])
  test(`malformed parent identity preserves unknown intent and hides business: ${JSON.stringify(invalid)}`, async () => {
    const h = setup();
    let bad = false;
    globalThis.fetch = async () =>
      Response.json(
        bad ? invalid : { authenticated: true, email: "Customer1", customerID: 1, track: "v1" },
      );
    h.start();
    await portalTick();
    h.slots.set(quoteConfirmStorageKey, seed());
    bad = true;
    h.listeners.focus();
    await portalTick();
    assert.equal(h.slots.get(quoteConfirmStorageKey), seed());
    assert.equal(h.find("button", "Sign out"), undefined);
  });
test("a freshly validated same account mounts a new portal session subtree", async () => {
  const h = setup();
  globalThis.fetch = async () =>
    Response.json({ authenticated: true, email: "Customer1", customerID: 1, track: "v1" });
  h.start();
  await portalTick();
  const subtree = () => [...h.nodes(h.render())].find((n) => n.props?.onExpired);
  const first = subtree().key;
  h.listeners.focus();
  await portalTick();
  assert.equal(subtree().props.customerID, 1);
  assert.notEqual(subtree().key, first);
});
test("random peer authentication signal preserves original intent until native identity is known", async () => {
  const h = setup();
  let id = 1;
  globalThis.fetch = async () =>
    Response.json({ authenticated: true, email: "Customer" + id, customerID: id, track: "v1" });
  h.start();
  await portalTick();
  h.slots.set(quoteConfirmStorageKey, seed());
  const signal = h.listeners.storage as unknown as (e: { key: string }) => void;
  signal({ key: "hua-customer-auth" });
  await portalTick();
  assert.equal(h.slots.get(quoteConfirmStorageKey), seed());
  id = 2;
  signal({ key: "hua-customer-auth" });
  await portalTick();
  assert.equal(h.slots.size, 0);
});
for (const contradictory of [
  { available: true, authenticated: false, email: "Customer1", customerID: 1, track: "v1" },
  { authenticated: false },
  { available: "false", authenticated: false },
  { available: true, authenticated: false, email: "Customer1", customerID: 1, track: "legacy" },
])
  test(`contradictory anonymous parent200 preserves intent: ${JSON.stringify(contradictory)}`, async () => {
    const h = setup();
    let bad = false;
    globalThis.fetch = async () =>
      Response.json(
        bad
          ? contradictory
          : { authenticated: true, email: "Customer1", customerID: 1, track: "v1" },
      );
    h.start();
    await portalTick();
    h.slots.set(quoteConfirmStorageKey, seed());
    bad = true;
    h.listeners.focus();
    await portalTick();
    assert.equal(h.slots.get(quoteConfirmStorageKey), seed());
    assert.equal(h.find("button", "Sign out"), undefined);
  });
test("silent logout cleanup failure cannot restore an old draft on same-account sign-in", async () => {
  const h = setup();
  let signedIn = true;
  const storage = window.sessionStorage;
  Object.defineProperty(storage, "removeItem", { configurable: true, value: () => {} });
  globalThis.fetch = async (_url, init) =>
    init?.method === "POST"
      ? ((signedIn = false), Response.json({ ok: true }))
      : Response.json(
          signedIn
            ? { authenticated: true, email: "Customer1", customerID: 1, track: "v1" }
            : { authenticated: false, available: true },
        );
  h.start();
  await portalTick();
  h.slots.set(quoteConfirmStorageKey, seed());
  await h.find("button", "Sign out").props.onClick();
  await portalTick();
  signedIn = true;
  h.listeners.focus();
  await portalTick();
  assert.equal(h.find("button", "Sign out"), undefined);
  Object.defineProperty(storage, "removeItem", {
    configurable: true,
    value: (k: string) => h.slots.delete(k),
  });
  h.listeners.focus();
  await portalTick();
  assert.ok(h.find("button", "Sign out"));
  assert.equal(h.slots.size, 0);
});
test("same native legacy customer refresh retains its versioned unknown intent", async () => {
  const h = setup();
  const original = JSON.stringify(
    quoteConfirmDraft(
      {
        customerID: 1,
        caseID: 8,
        quoteID: 12,
        expectedQuoteUpdatedAt: "2026-12-03T00:00:00.000Z",
        track: "legacy",
      },
      key,
    ),
  );
  h.slots.set(quoteConfirmStorageKey, original);
  globalThis.fetch = async (url) =>
    String(url).startsWith("/api/business")
      ? Response.json({ cases: [] })
      : Response.json({ email: "A", customerID: 1, track: "legacy" });
  h.start();
  await portalTick();
  assert.equal(h.slots.get(quoteConfirmStorageKey), original);
  assert.ok(h.find("button", "Sign out"));
});
test("legacy scope reload retains session subtree while late business cannot enter A-B-A", async () => {
  const h = setup();
  let account = 1,
    hold = false,
    pending!: (r: Response) => void;
  globalThis.fetch = async (url) => {
    if (String(url).startsWith("/api/business")) {
      if (hold) {
        hold = false;
        return new Promise<Response>((r) => {
          pending = r;
        });
      }
      return Response.json({ cases: [] });
    }
    return Response.json({
      email: "Customer" + account,
      customerID: account,
      track: "legacy",
      inquiries: [],
      notifications: [],
      conversations: [],
    });
  };
  h.start();
  await portalTick();
  const provider = () =>
    [...h.nodes(h.render())].find((n) => n.props?.reload && n.props?.onExpired);
  const first = provider();
  hold = true;
  first.props.reload();
  await portalTick();
  assert.ok(h.find("button", "Sign out"));
  assert.equal(provider().key, first.key);
  account = 2;
  h.listeners.focus();
  await portalTick();
  account = 1;
  h.listeners.focus();
  await portalTick();
  const latestKey = provider().key;
  assert.notEqual(latestKey, first.key);
  pending(Response.json({ cases: [{ id: 99, title: "STALE LEGACY", quotes: [] }] }));
  await portalTick();
  assert.equal(provider().key, latestKey);
  assert.ok(h.find("p", "Customer1"));
  assert.equal(
    [...h.nodes(h.render())].some((n) => n.props?.children === "STALE LEGACY"),
    false,
  );
});
test("legacy notification read cannot supersede a current confirmation identity refusal", async () => {
  const h = setup();
  let finish!: (r: Response) => void;
  globalThis.fetch = async (url, init) =>
    init?.method === "POST"
      ? new Promise<Response>((r) => {
          finish = r;
        })
      : String(url).startsWith("/api/business")
        ? Response.json({ cases: [] })
        : Response.json({
            email: "A",
            customerID: 1,
            track: "legacy",
            notifications: [{ id: 1, type: "case-stage" }],
          });
  h.start();
  await portalTick();
  const current = h.scope();
  const raw = JSON.stringify(
    quoteConfirmDraft(
      {
        customerID: 1,
        caseID: 8,
        quoteID: 12,
        expectedQuoteUpdatedAt: "2026-12-03T00:00:00.000Z",
        track: "legacy",
      },
      key,
    ),
  );
  h.slots.set(quoteConfirmStorageKey, raw);
  const pending = h.find("button", "Mark as read").props.onClick();
  await portalTick();
  try {
    current(401);
    assert.equal(h.find("button", "Sign out"), undefined);
    assert.equal(h.slots.size, 0);
  } finally {
    finish(new Response("{}", { status: 503 }));
    await pending;
  }
});

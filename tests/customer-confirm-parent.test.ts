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

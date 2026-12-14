import assert from "node:assert/strict";
import test from "node:test";
import { createQuoteV3CustomerRecovery } from "../src/components/customer/quote-v3/recovery.ts";
import {
  quoteV3CustomerDraft,
  quoteV3CustomerStorageKey as slot,
} from "../src/components/customer/quote-v3/draft.ts";
import { quoteConfirmStorageKey as oldSlot } from "../src/components/customer/quote-confirm-draft.ts";
const target = {
  sessionBinding: "a".repeat(64),
  customerID: 4,
  caseID: 8,
  quoteID: 12,
  expectedQuoteUpdatedAt: "2026-12-14T00:00:00.001Z",
  expectedQuoteFingerprint: "11".repeat(32),
};
const key = "11111111-1111-4111-8111-111111111111";
function harness(track?: "legacy") {
  const t = { ...target, ...(track && { track }) },
    slots = new Map<string, string>();
  const native = { authenticated: true, customerID: 4, track: track ?? "v1", email: "fixture" };
  const c = { id: 8, capabilities: { view: true, confirmQuote: true } };
  const q = {
    id: 12,
    lineFormat: 3,
    serviceCase: 8,
    contractFingerprint: t.expectedQuoteFingerprint,
    updatedAt: "2026-12-15T00:00:00.000Z",
  };
  const p = (docs: unknown[]) =>
    Response.json({ page: 1, totalDocs: docs.length, hasMore: false, docs });
  const writes: string[] = [];
  const h = {
    marker: "a".repeat(64),
    deniedAtQuotes: false,
    expire: 0,
    native: () => Response.json(native),
    post: async () => Response.json({ case: 8, quote: 12, duplicate: true }),
  };
  const storage = {
    getItem: (k: string) => slots.get(k) ?? null,
    setItem: (k: string, v: string) => {
      slots.set(k, v);
    },
    removeItem: (k: string) => {
      slots.delete(k);
    },
  };
  const make = () =>
    createQuoteV3CustomerRecovery({
      customerID: 4,
      track,
      storage,
      expired: () => {
        h.expire++;
      },
      request: async (url, init) => {
        if (init?.method === "POST") {
          assert.equal(url, "/api/business/customer/quote-v3");
          assert.equal(
            new Headers(init.headers).get("X-Quote-Confirmation-Session"),
            t.sessionBinding,
          );
          writes.push(String(init.body));
          return h.post();
        }
        if (url.startsWith("/api/customer?")) return h.native();
        if (track)
          return Response.json(
            { cases: [{ ...c, quotes: [q] }] },
            { headers: { "X-Quote-Confirmation-Session": h.marker } },
          );
        if (url.includes("resource=cases")) return p([c]);
        const protectedRead =
          new Headers(init?.headers).get("X-Quote-Confirmation-Session") === "read";
        if (protectedRead && (h.deniedAtQuotes || !c.capabilities.confirmQuote))
          return new Response(null, { status: 404 });
        const result = p([q]);
        if (protectedRead) result.headers.set("X-Quote-Confirmation-Session", h.marker);
        return result;
      },
    });
  const d = quoteV3CustomerDraft(t, key);
  return { h, t, slots, storage, make, d, native, c, q, writes };
}
for (const track of [undefined, "legacy"] as const)
  test(
    "replay preserves approved target and exact original bytes on " + (track ?? "scoped"),
    async () => {
      const { slots, make, d, writes } = harness(track);
      slots.set(slot, JSON.stringify(d));
      const e = make();
      assert.equal(e.snapshot().draft, undefined);
      assert.equal(await e.check(), true);
      assert.equal(e.snapshot().draft?.body, d.body);
      assert.equal(writes.length, 0);
      assert.equal(await e.retry(), true);
      assert.deepEqual(writes, [d.body]);
      assert.equal(slots.size, 0);
    },
  );
test("confirmation grant, frozen fingerprint and current account are each required before recovery", async () => {
  for (const field of ["grant", "fingerprint", "identity", "wrong-case", "old-format"]) {
    const { slots, make, d, c, q, native, writes } = harness();
    if (field === "grant") c.capabilities.confirmQuote = false;
    if (field === "identity") native.customerID++;
    if (field === "fingerprint") q.contractFingerprint = "a".repeat(64);
    if (field === "wrong-case") q.serviceCase++;
    if (field === "old-format") q.lineFormat = 2;
    slots.set(slot, JSON.stringify(d));
    const e = make();
    assert.equal(await e.check(), false, field);
    assert.equal(e.snapshot().draft, undefined, field);
    await e.retry();
    assert.deepEqual(writes, [], field);
  }
});
test("unknown and conflict use different recovery actions; unavailable storage cannot clear the lock", async () => {
  const { h, make, t, writes, slots, storage } = harness();
  const engine = make();
  assert.equal(await engine.submit(t, false), false);
  assert.equal(slots.size, 0);
  h.post = async () =>
    Response.json(
      { error: "Quote request could not be completed", outcome: "unknown" },
      { status: 409 },
    );
  assert.equal(await engine.submit(t, true), false);
  const original = writes[0];
  assert.equal(engine.snapshot().state, "unknown");
  assert.equal(engine.reviewConflict(), false);
  h.post = async () =>
    Response.json({ error: "Quote request could not be completed" }, { status: 409 });
  assert.equal(await engine.retry(), false);
  assert.equal(engine.snapshot().state, "conflict");
  await engine.retry();
  assert.deepEqual(writes, [original, original]);
  storage.removeItem = () => {};
  assert.equal(engine.reviewConflict(), false);
  assert.equal(engine.snapshot().blocked, true);
  assert.equal(slots.has(slot), true);
});
test("legacy slot blocks v2 submission; concurrent slot changes and late results preserve both slots", async () => {
  const { h, make, t, writes, slots } = harness();
  slots.set(oldSlot, "broken");
  const a = make();
  await a.submit(t, true);
  assert.deepEqual(writes, []);
  assert.equal(slots.size, 1);
  slots.delete(oldSlot);
  let finish!: (r: Response) => void;
  h.post = () =>
    new Promise((r) => {
      finish = r;
    });
  const b = make(),
    inFlight = b.submit(t, true);
  while (!finish) await new Promise((r) => setImmediate(r));
  b.dispose();
  const original = slots.get(slot);
  slots.set(oldSlot, "later");
  finish(Response.json({ case: 8, quote: 12 }));
  await inFlight;
  assert.equal(slots.get(slot), original);
  assert.equal(slots.get(oldSlot), "later");
  const c = make();
  assert.equal(c.snapshot().blocked, true);
  assert.equal(await c.check(), false);
});

test("revoked access after a definitive conflict cannot turn it into a retryable original", async () => {
  const { h, t, c, make, writes } = harness();
  h.post = async () =>
    Response.json({ error: "Quote request could not be completed" }, { status: 409 });
  const e = make();
  await e.submit(t, true);
  assert.equal(e.snapshot().state, "conflict");
  c.capabilities.confirmQuote = false;
  await e.check();
  assert.equal(e.snapshot().draft, undefined);
  c.capabilities.confirmQuote = true;
  await e.check();
  await e.retry();
  assert.equal(writes.length, 1);
  assert.equal(e.snapshot().state, "conflict");
});

test("late loss of confirm permission is checked on the frozen quote read", async () => {
  const { h, make, slots, d, writes } = harness();
  slots.set(slot, JSON.stringify(d));
  h.deniedAtQuotes = true;
  const e = make();
  await e.check();
  assert.equal(e.snapshot().draft, undefined);
  await e.retry();
  assert.equal(writes.length, 0);
  assert.ok(slots.get(slot));
});
test("a fresh page and a new native session of the same account cannot restore the old intent", async () => {
  const { h, make, slots, d, writes } = harness();
  slots.set(slot, JSON.stringify(d));
  h.marker = "b".repeat(64);
  const e = make();
  await e.check();
  assert.equal(e.snapshot().draft, undefined);
  await e.retry();
  assert.equal(writes.length, 0);
});
test("an origin-refused POST preserves an unknown intent of the still-authenticated customer", async () => {
  const { h, make, slots, d } = harness();
  slots.set(slot, JSON.stringify(d));
  h.post = async () =>
    Response.json({ error: "Quote request could not be completed" }, { status: 403 });
  const e = make();
  await e.retry();
  assert.equal(h.expire, 0);
  assert.equal(JSON.parse(slots.get(slot)!).body, d.body);
  assert.equal(e.snapshot().state, "unknown");
});
test("a peer appearing during native verification cannot keep an anonymous portal signed in", async () => {
  const { h, make, slots, d } = harness();
  slots.set(slot, JSON.stringify(d));
  h.native = () => {
    slots.set(oldSlot, "peer");
    return Response.json({ authenticated: false, available: true });
  };
  const e = make();
  await e.check();
  assert.equal(h.expire, 1);
  assert.equal(e.snapshot().draft, undefined);
});

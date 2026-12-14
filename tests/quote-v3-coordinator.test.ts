import assert from "node:assert/strict";
import test from "node:test";
import { quoteConfirmationRecovery } from "../src/components/customer/quote-confirm-recovery.ts";
import { quoteConfirmStorageKey } from "../src/components/customer/quote-confirm-draft.ts";
const modern = "hua-customer-quote-confirm:v2";
const oldTarget = {
  customerID: 4,
  caseID: 8,
  quoteID: 12,
  expectedQuoteUpdatedAt: "2026-12-14T00:00:00.000Z",
};
test("an occupied or damaged format 3 slot freezes a fresh legacy intent before any write", async () => {
  const slots = new Map([[modern, "damaged"]]);
  let requests = 0;
  const engine = quoteConfirmationRecovery({
    customerID: 4,
    storage: {
      getItem: (k) => slots.get(k) ?? null,
      setItem: (k, v) => {
        slots.set(k, v);
      },
      removeItem: (k) => {
        slots.delete(k);
      },
    },
    request: async () => {
      requests++;
      return new Response(null, { status: 503 });
    },
  });
  await engine.start(oldTarget, true);
  assert.equal(slots.has(quoteConfirmStorageKey), false);
  assert.equal(requests, 0);
  assert.equal(slots.get(modern), "damaged");
});

test("a failed logout removal cannot be recovered as a valid prior confirmation after a reload", async () => {
  const { retainCustomerConfirmations } =
    await import("../src/components/customer/quote-v3/coordinator.ts");
  const { quoteV3CustomerDraft, restoreQuoteV3CustomerDraft } =
    await import("../src/components/customer/quote-v3/draft.ts");
  const saved = JSON.stringify(
    quoteV3CustomerDraft(
      { ...oldTarget, sessionBinding: "a".repeat(64), expectedQuoteFingerprint: "f".repeat(64) },
      crypto.randomUUID(),
    ),
  );
  const slots = new Map([[modern, saved]]);
  const storage = {
    getItem: (k: string) => slots.get(k) ?? null,
    removeItem: () => {},
    setItem: (k: string, v: string) => {
      slots.set(k, v);
    },
  };
  assert.equal(retainCustomerConfirmations(undefined, storage), false);
  assert.equal(restoreQuoteV3CustomerDraft(slots.get(modern)!), undefined);
  assert.equal(slots.has(quoteConfirmStorageKey), false);
});

test("logout during a storage read failure still invalidates the former record on A to B to A", async () => {
  const { retainCustomerConfirmations } =
    await import("../src/components/customer/quote-v3/coordinator.ts");
  const { quoteV3CustomerDraft } = await import("../src/components/customer/quote-v3/draft.ts");
  const slots = new Map([
    [
      modern,
      JSON.stringify(
        quoteV3CustomerDraft(
          {
            ...oldTarget,
            sessionBinding: "a".repeat(64),
            expectedQuoteFingerprint: "f".repeat(64),
          },
          crypto.randomUUID(),
        ),
      ),
    ],
  ]);
  let unavailable = true;
  const storage = {
    getItem: (k: string) => {
      if (k === modern && unavailable) throw Error("fixture: storage unavailable");
      return slots.get(k) ?? null;
    },
    removeItem: (k: string) => {
      slots.delete(k);
    },
    setItem: (k: string, v: string) => {
      slots.set(k, v);
    },
  };
  assert.equal(retainCustomerConfirmations(undefined, storage), false);
  assert.equal(retainCustomerConfirmations(5, storage), false);
  unavailable = false;
  assert.equal(retainCustomerConfirmations(4, storage), true);
  assert.equal(slots.size, 0);
});

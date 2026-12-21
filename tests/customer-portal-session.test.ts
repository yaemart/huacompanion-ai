import assert from "node:assert/strict";
import test from "node:test";
test("portal epochs fence old account results and A-B-A responses", async () => {
  const { portalEpoch } = await import("../src/components/customer/portal-session.ts");
  const e = portalEpoch(),
    a = e.begin();
  e.invalidate();
  const b = e.begin();
  const a2 = e.begin();
  assert.equal(e.current(a), false);
  assert.equal(e.current(b), false);
  assert.equal(e.current(a2), true);
  e.invalidate();
  assert.equal(e.current(a2), false);
});

test("orders links locate the list without displacing a confirmation receipt", async (t) => {
  const { scrollToOrders } = await import("../src/components/customer/portal-session.ts");
  const location = { hash: "#account" };
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location } });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
  });
  let receipt = false;
  let jumps = 0;
  const target = {
    closest: () => ({
      querySelector: (selector: string) => selector === ".quote-success" && receipt,
    }),
    scrollIntoView: () => jumps++,
  } as unknown as HTMLElement;
  scrollToOrders(target);
  assert.equal(jumps, 0);
  location.hash = "#orders";
  scrollToOrders(target);
  assert.equal(jumps, 1);
  receipt = true;
  scrollToOrders(target);
  assert.equal(jumps, 1);
});

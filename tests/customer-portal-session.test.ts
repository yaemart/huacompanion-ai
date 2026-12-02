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

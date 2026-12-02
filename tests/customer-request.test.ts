import assert from "node:assert/strict";
import test from "node:test";
test("customer resource expected identity is strict, stripped and cannot cross accounts", async () => {
  const { bindCustomerQuery } = await import("../src/lib/customer-request.ts");
  assert.equal(
    bindCustomerQuery(new URLSearchParams("resource=cases&expectedCustomerID=4"), 4).toString(),
    "resource=cases",
  );
  assert.equal(
    bindCustomerQuery(new URLSearchParams("resource=cases"), 4).toString(),
    "resource=cases",
  );
  for (const q of [
    "expectedCustomerID=5",
    "expectedCustomerID=4&expectedCustomerID=4",
    "expectedCustomerID=04",
    "expectedCustomerID=1e0",
    "expectedCustomerID=0",
    "expectedCustomerID=2147483648",
  ])
    assert.throws(() => bindCustomerQuery(new URLSearchParams(q), 4));
});

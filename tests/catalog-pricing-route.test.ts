import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogMaintenanceUnavailableResponse } from "../src/server/catalog/maintenance-release.ts";

test("catalog maintenance disabled response is no-store and unavailable", async () => {
  const response = catalogMaintenanceUnavailableResponse();
  assert.equal(response.status, 503);
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(await response.json(), { error: "目录版本维护暂未开放" });
});

import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { guardRefused } from "./helpers/customer-access-upgrade-guard.ts";
test("guard verification cannot accept an actual child timeout as authorization denial", () => {
  const result = spawnSync(process.execPath, ["-e", "setTimeout(()=>{},5000)"], {
    timeout: 100,
    encoding: "utf8",
  });
  assert.equal(result.status, null);
  assert.equal((result.error as NodeJS.ErrnoException)?.code, "ETIMEDOUT");
  assert.throws(() => guardRefused(result, /Parent restore runner/));
});
test("guard verification rejects an unrelated child exception", () => {
  const result = spawnSync(process.execPath, ["-e", "throw Error('unrelated fixture failure')"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.throws(() => guardRefused(result, /Parent restore runner/));
});
test("guard verification requires the expected rejection and a normal child exit", () => {
  const result = spawnSync(
    process.execPath,
    ["-e", "throw Error('Parent restore runner required')"],
    { encoding: "utf8" },
  );
  assert.doesNotThrow(() => guardRefused(result, /Parent restore runner required/));
});

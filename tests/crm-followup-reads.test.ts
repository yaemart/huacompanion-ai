import test from "node:test";
import assert from "node:assert/strict";
import { readIfCurrent } from "../src/lib/crm-current-read.ts";
test("review: an old panel error cannot clear the new panel or its draft", async () => {
  let reject!: (e: Error) => void;
  let active = true;
  const calls: string[] = [];
  const reading = readIfCurrent(
    () =>
      new Promise((_, r) => {
        reject = r;
      }),
    () => active,
    () => calls.push("old success"),
    () => calls.push("cleared new B"),
  );
  active = false;
  reject(new Error("old A 404"));
  await reading;
  assert.equal(calls.length, 0);
  await readIfCurrent(
    async () => "B",
    () => true,
    (v) => calls.push(v),
    () => calls.push("error"),
  );
  assert.deepEqual(calls, ["B"]);
});
test("review: continuation paging preserves the chosen old candidate version", async () => {
  const { mergeContinuationPage } = await import("../src/lib/crm-followup-ui.ts");
  const old = { id: 4, revision: 2 },
    fresh = { id: 4, revision: 9 };
  const page = mergeContinuationPage([old] as never, [fresh, { id: 5, revision: 1 }] as never, 4);
  assert.equal(page.find((x) => x.id === 4)?.revision, 2);
  assert.equal(page.length, 2);
});

import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { existsSync } from "node:fs";
import { once } from "node:events";
import { crmCancellation } from "../../scripts/lib/crm-run-child.mjs";

// Exercise the real owner after both databases and its private project exist.
const cancellation = crmCancellation();
const child = fork("scripts/test-crm.mjs", ["finance-storage", "--cancel-probe"], { silent: true });
const stop = () => child.kill("SIGTERM");
cancellation.signal.addEventListener("abort", stop, { once: true });
let project;
let output = "";
child.stdout.on("data", (data) => {
  output += data;
});
child.stderr.on("data", (data) => {
  output += data;
});
child.once("message", (message) => {
  project = message.project;
  stop();
});
try {
  const [code, signal] = await once(child, "close");
  cancellation.signal.throwIfAborted();
  assert.ok(project, "finance owner must handle cancellation before the signal probe");
  assert.equal(signal, null);
  assert.equal(code, 1);
  assert.match(output, /CRM child cancelled or failed|CRM runner cancelled/);
  assert.match(output, /Finance run-owned databases remaining: 0/);
  assert.equal(existsSync(project), false);
  console.log(
    "PASS FIN10 SIGTERM after preflight removes both owned databases and private project",
  );
} finally {
  cancellation.signal.removeEventListener("abort", stop);
  cancellation.dispose();
}

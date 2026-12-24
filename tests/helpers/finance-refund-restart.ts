import assert from "node:assert/strict";
import { financePreflight } from "./finance-preflight.mjs";

// Start a new process and connection pool with only the isolated case and attempt identifiers.
await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-refund-attempts");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const { financeStorage } = await import("../../src/server/finance/storage");
  const { readBalances } = await import("../../src/server/finance/balances");
  const { signedOutflows, refundStages } = await import("../../src/server/finance/outflow-history");
  await financeStorage(p, true, async (ctx) => {
    const caseID = Number(process.argv[2]);
    const rows = await signedOutflows(ctx, caseID);
    const attempts = rows.filter(
      (r) => r.cmd.action === "start-outflow" && r.cmd.attemptKey === process.argv[3],
    );
    assert.equal(attempts.length, 1);
    const cmd = attempts[0].cmd;
    assert.equal(cmd.action, "start-outflow");
    assert.equal(cmd.hold.kind, "refund");
    assert.equal(refundStages(rows, cmd.hold.approvalID).get(cmd.hold.allocationKey), "unknown");
    const state = await readBalances(ctx, caseID);
    assert.equal(state.status, "known");
    assert.equal(state.installments[0].H, 40000n);
  });
} finally {
  await p.destroy();
}
process.exit(0);

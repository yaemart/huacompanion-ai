import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const { parseCutoverCommand, assertCutoverTransaction } =
    await import("../../src/server/customer/access-cutover-input");
  const { accessTransaction } = await import("../../src/server/customer/access-transaction");
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const valid = {
    action: "apply-cutover",
    operationKey: randomUUID().toUpperCase(),
    expectedActorID: 1,
    customerID: 1,
    baselineDigest: "a".repeat(64),
    reason: "  Fictional explicit account review  ",
  };
  const before = await databaseFingerprints(pool);
  const result = parseCutoverCommand(valid);
  assert.equal(result.operationKey, valid.operationKey.toLowerCase());
  assert.equal(result.reason, "Fictional explicit account review");
  assert.deepEqual(result.confirmations, []);
  const normalized = parseCutoverCommand({
    ...valid,
    confirmations: [
      { caseID: 2, evidence: "  Fictional second evidence " },
      { caseID: 1, evidence: "Fictional first evidence" },
    ],
  });
  assert.deepEqual(normalized.confirmations, [
    { caseID: 1, evidence: "Fictional first evidence" },
    { caseID: 2, evidence: "Fictional second evidence" },
  ]);
  for (const raw of [
    null,
    [],
    { ...valid, action: "wrong" },
    { ...valid, extra: true },
    { ...valid, operationKey: "bad" },
    { ...valid, baselineDigest: "A".repeat(64) },
    { ...valid, expectedActorID: 0 },
    { ...valid, customerID: 2147483648 },
    { ...valid, reason: "short" },
    { ...valid, confirmations: null },
    { ...valid, confirmations: [{ caseID: 1, evidence: "short" }] },
    { ...valid, confirmations: [{ caseID: 1, evidence: "Fictional evidence", extra: true }] },
    {
      ...valid,
      confirmations: [
        { caseID: 1, evidence: "Fictional evidence" },
        { caseID: 1, evidence: "Fictional duplicate" },
      ],
    },
    {
      ...valid,
      confirmations: Array.from({ length: 201 }, (_, i) => ({
        caseID: i + 1,
        evidence: "Fictional authority evidence",
      })),
    },
  ])
    assert.throws(() => parseCutoverCommand(raw), { status: 400 });
  assert.throws(() => parseCutoverCommand({ ...valid, confirmations: Array(1) }), { status: 400 });
  assert.equal(
    parseCutoverCommand({
      ...valid,
      confirmations: Array.from({ length: 200 }, (_, i) => ({
        caseID: i + 1,
        evidence: "Fictional authority evidence",
      })),
    }).confirmations.length,
    200,
  );
  await accessTransaction(p, "cutover", (req) => assertCutoverTransaction(p, req));
  await assert.rejects(
    () => accessTransaction(p, "write", (req) => assertCutoverTransaction(p, req)),
    { status: 503 },
  );
  await assert.rejects(() => assertCutoverTransaction(p, {}), { status: 503 });
  assert.deepEqual(await databaseFingerprints(pool), before);
  const { testCutoverFoundation } = await import("../helpers/customer-cutover-foundation");
  await testCutoverFoundation(p);
  console.log(
    "PASS B2a foundation: strict normalized contracts, complete locks, historical coverage and zero product cutover",
  );
} finally {
  await p.destroy();
}
process.exit(0);

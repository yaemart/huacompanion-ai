import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { cutoverFixture } from "../helpers/customer-cutover-fixture";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const { executeCutoverWithinTransaction, applyCustomerCutover, legacyCoverageComplete } =
    await import("../../src/server/customer/access-cutover");
  const { accessTransaction } = await import("../../src/server/customer/access-transaction");
  const password = randomUUID();
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional cutover admin",
      email: `${randomUUID()}@example.invalid`,
      password,
      role: "admin",
      active: true,
    },
  });
  const login = await p.login({ collection: "staff", data: { email: admin.email, password } });
  const actor = { id: admin.id, headers: new Headers({ authorization: `JWT ${login.token}` }) };
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const run = (command: unknown, payload = p, identity = actor) =>
    accessTransaction(p, "cutover", (req) =>
      executeCutoverWithinTransaction(payload, identity, command, req),
    );
  const f = await cutoverFixture(p, admin, actor, true, true);
  const beforeGate = await databaseFingerprints(pool);
  await assert.rejects(() => applyCustomerCutover(p, actor, f.command), { status: 503 });
  assert.deepEqual(await databaseFingerprints(pool), beforeGate);
  const oldTables = beforeGate.filter(
    (t) =>
      ![
        "customer_business_grants",
        "customer_grant_sources",
        "customer_access_cutovers",
        "customer_access_receipts",
        "audit_events",
      ].includes(t.table),
  );
  const result = await run(f.command);
  assert.equal(result.importedViews, 2);
  assert.equal(result.confirmedCases, 0);
  assert.deepEqual(result.reviewCases, [f.serviceCase!.id]);
  assert.equal(result.replayed, false);
  assert.deepEqual(await databaseFingerprints(pool, oldTables), oldTables);
  const slots = (
    await p.find({
      collection: "customer-business-grants",
      where: { customer: { equals: f.customer.id } },
      pagination: false,
    })
  ).docs;
  assert.equal(slots.length, 2);
  assert.ok(slots.every((s) => s.capability === "view" && s.revision === 1));
  const sources = (await p.find({ collection: "customer-grant-sources", pagination: false })).docs;
  assert.equal(sources.filter((s) => s.kind === "legacy-import").length, 4);
  const marker = await p.findByID({ collection: "customer-access-cutovers", id: result.cutoverID });
  const coverage = marker.coverage as unknown as {
    legacyLinkID: number;
    sourceIDs: number[];
    messageState: string;
  }[];
  assert.equal(coverage.length, 2);
  assert.ok(coverage.every((c) => c.sourceIDs.length === 2 && c.messageState === "unavailable"));
  for (const link of f.links)
    assert.equal(
      await accessTransaction(p, "read", (req) => legacyCoverageComplete(p, link.id, req)),
      true,
    );
  const replayBefore = await databaseFingerprints(pool);
  assert.deepEqual(await run(f.command), { ...result, replayed: true });
  assert.deepEqual(await databaseFingerprints(pool), replayBefore);
  await assert.rejects(() => run({ ...f.command, reason: "different fictional approval" }), {
    status: 409,
  });
  assert.deepEqual(await databaseFingerprints(pool), replayBefore);
  await (await import("../helpers/customer-cutover-review")).testCutoverReview(p, admin, actor, f);
  await (await import("../helpers/customer-cutover-cases")).testCutoverCases(p, admin, actor);
  await (await import("../helpers/customer-cutover-races")).testCutoverRaces(p, admin, actor);
  console.log(
    "PASS B2 cutover: complete import, historical rows unchanged, explicit evidence only, coverage, replay and transaction recovery",
  );
} finally {
  await p.destroy();
}
process.exit(0);

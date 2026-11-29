import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
export async function testCustomerAccessCore(payload: Payload): Promise<void> {
  const { accessTransaction } = await import("../../src/server/customer/access-transaction");
  const { hasBusinessCapability } = await import("../../src/server/customer/access-read");
  const { currentAccessCustomer } = await import("../../src/server/customer/access-auth");
  const { customerAccessWriteToken } = await import("../../src/server/customer/access-trusted");
  const pool = (payload.db as unknown as PostgresAdapter).pool;
  const admin = await payload.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional admin",
      email: `${randomUUID()}@example.invalid`,
      password: randomUUID(),
      role: "admin",
      active: true,
    },
  });
  const q = await payload.create({
    collection: "inquiries",
    data: {
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      name: "Fictional",
      email: "fixture@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "new",
    },
  });
  const c = await payload.create({
    collection: "customer-accounts",
    data: { email: "fixture@example.invalid", verifiedAt: new Date().toISOString(), active: true },
  });
  const other = await payload.create({
    collection: "customer-accounts",
    data: { email: "other@example.invalid", verifiedAt: new Date().toISOString(), active: true },
  });
  const sc = await payload.create({
    collection: "service-cases",
    data: { inquiry: q.id, title: "Fictional", stage: "received", revision: 1 },
  });
  await payload.create({
    collection: "customer-access-cutovers",
    context: { customerAccessWriteToken },
    data: {
      customer: c.id,
      revision: 1,
      kind: "native",
      appliedAt: new Date().toISOString(),
      baselineDigest: "a".repeat(64),
      coverage: [],
      reviewCases: [],
    },
  });
  const { customerAccessReleased } = await import("../../src/server/customer/access-release");
  const { customerHash } = await import("../../src/lib/customer");
  const { requireAccessTarget } = await import("../../src/server/customer/access-auth");
  const token = "a".repeat(64);
  const session = await payload.create({
    collection: "customer-sessions",
    data: {
      customer: c.id,
      tokenHash: customerHash(token),
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    },
  });
  const target = { kind: "service-case" as const, id: sc.id };
  const before = await databaseFingerprints(pool);
  assert.equal(customerAccessReleased(), false);
  await assert.rejects(
    () =>
      accessTransaction(payload, "read", (req) =>
        currentAccessCustomer(payload, { id: c.id, customerSessionID: session.id }, req),
      ),
    { status: 401 },
  );
  await payload.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  const enabledBefore = await databaseFingerprints(pool);
  await assert.rejects(
    () =>
      accessTransaction(payload, "read", (req) =>
        currentAccessCustomer(payload, { id: c.id }, req),
      ),
    { status: 401 },
  );
  assert.equal(
    (
      await accessTransaction(payload, "read", (req) =>
        currentAccessCustomer(payload, { id: c.id, customerSessionID: session.id }, req),
      )
    ).id,
    c.id,
  );
  assert.equal(
    await accessTransaction(payload, "read", (req) =>
      hasBusinessCapability(payload, c.id, target, "view", req),
    ),
    false,
  );
  await accessTransaction(payload, "read", (req) =>
    requireAccessTarget(payload, { ...admin, collection: "staff" }, target, req),
  );
  assert.notDeepEqual(await databaseFingerprints(pool), before);
  assert.deepEqual(await databaseFingerprints(pool), enabledBefore);
  const context = { customerAccessWriteToken };
  const grant = await payload.create({
    collection: "customer-business-grants",
    context,
    data: {
      customer: c.id,
      targetKind: "service-case",
      serviceCase: sc.id,
      capability: "view",
      revision: 1,
    },
  });
  const confirm = await payload.create({
    collection: "customer-business-grants",
    context,
    data: {
      customer: c.id,
      targetKind: "service-case",
      serviceCase: sc.id,
      capability: "confirm-quote",
      revision: 1,
    },
  });
  const sourceData = {
    kind: "independent" as const,
    evidence: "fictional evidence",
    reason: "fictional reason",
    createdBy: admin.id,
    grantedAt: new Date().toISOString(),
  };
  const source = await payload.create({
    collection: "customer-grant-sources",
    context,
    data: { ...sourceData, grant: grant.id },
  });
  await payload.create({
    collection: "customer-grant-sources",
    context,
    data: { ...sourceData, grant: confirm.id },
  });
  assert.equal(
    await accessTransaction(payload, "read", (req) =>
      hasBusinessCapability(payload, c.id, target, "view", req),
    ),
    true,
  );
  assert.equal(
    await accessTransaction(payload, "read", (req) =>
      hasBusinessCapability(payload, c.id, target, "confirm-quote", req),
    ),
    true,
  );
  assert.equal(
    await accessTransaction(payload, "read", (req) =>
      hasBusinessCapability(payload, other.id, target, "view", req),
    ),
    false,
  );
  await payload.update({
    collection: "customer-grant-sources",
    id: source.id,
    context,
    data: {
      revokedBy: admin.id,
      revokedAt: new Date().toISOString(),
      revocationReason: "revoked by staff",
    },
  });
  assert.equal(
    await accessTransaction(payload, "read", (req) =>
      hasBusinessCapability(payload, c.id, target, "confirm-quote", req),
    ),
    false,
  );
  await payload.update({
    collection: "customer-sessions",
    id: session.id,
    data: { revokedAt: new Date().toISOString() },
  });
  await assert.rejects(
    () =>
      accessTransaction(payload, "read", (req) =>
        currentAccessCustomer(payload, { id: c.id, customerSessionID: session.id }, req),
      ),
    { status: 401 },
  );
  const blocker = await pool.connect();
  try {
    await blocker.query("SELECT pg_advisory_lock(726281)");
    const update = payload.update({
      collection: "customer-accounts",
      id: c.id,
      data: { active: false },
    });
    let waiting = false;
    for (let i = 0; i < 100; i++) {
      const result = await pool.query(
        "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=726281 AND NOT granted AND pid<>pg_backend_pid()",
      );
      if (result.rowCount) {
        waiting = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(waiting, true, "account disable must wait for business authorization lock");
    await blocker.query("SELECT pg_advisory_unlock(726281)");
    await update;
  } finally {
    await blocker.query("SELECT pg_advisory_unlock_all()");
    blocker.release();
  }
  console.log(
    "PASS scoped access read: closed product, account/session validity, effective view/confirm and account lock",
  );
}
try {
  await testCustomerAccessCore(p);
} finally {
  await p.destroy();
}
process.exit(0);

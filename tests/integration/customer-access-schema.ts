import * as decisions from "../../src/migrations/20261217_080000_delivery_decisions";
import assert from "node:assert/strict";
import type { Payload } from "payload";
import { randomUUID } from "node:crypto";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
export async function testCustomerAccessSchema(payload: Payload): Promise<void> {
  const pool = (payload.db as unknown as PostgresAdapter).pool;
  const result = await pool.query("SELECT to_regclass('public.customer_business_grants') AS name");
  assert.equal(
    result.rows[0].name,
    "customer_business_grants",
    "new private access schema must exist",
  );
  const { up, down } =
    await import("../../src/migrations/20261129_100000_customer_business_access");
  const { customerAccessWriteToken } = await import("../../src/server/customer/access-trusted");
  const trusted = { customerAccessWriteToken };
  const migrate = async (fn: typeof up, rollback = false) => {
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const adapter = {
        db: { execute: (query: string) => db.query(query) },
      } as unknown as Parameters<typeof decisions.up>[0];
      if (fn === down) await decisions.down(adapter);
      await fn({ db: { execute: (sql: string) => db.query(sql) } } as unknown as Parameters<
        typeof up
      >[0]);
      if (fn === up) await decisions.up(adapter);
      await db.query(rollback ? "ROLLBACK" : "COMMIT");
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    } finally {
      db.release();
    }
  };
  await migrate(down);
  await migrate(up);
  await migrate(down);
  await migrate(up);
  const admin = await payload.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional A1 admin",
      email: `${randomUUID()}@example.invalid`,
      password: randomUUID(),
      role: "admin",
      active: true,
    },
  });
  const inquiry = await payload.create({
    collection: "inquiries",
    data: {
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      name: "Fictional access customer",
      email: "a1@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "new",
    },
  });
  const account = await payload.create({
    collection: "customer-accounts",
    data: { email: "a1@example.invalid", verifiedAt: new Date().toISOString(), active: true },
  });
  const serviceCase = await payload.create({
    collection: "service-cases",
    data: {
      inquiry: inquiry.id,
      title: "Fictional prior service case",
      stage: "received",
      revision: 1,
    },
  });
  await payload.create({
    collection: "service-quotes",
    data: {
      serviceCase: serviceCase.id,
      dedupe: randomUUID(),
      revision: 1,
      status: "draft",
      title: "Fictional prior quote",
      scope: "Fictional scope",
      included: "Fictional included",
      excluded: "Fictional excluded",
      terms: "Fictional terms",
      currency: "CNY",
      createdBy: admin.id,
      lines: [{ label: "Fictional prior item", quantity: 1, unitMinor: 100 }],
      totalMinor: 100,
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    },
  });
  const old = (await databaseFingerprints(pool)).filter(
    (t) =>
      !t.table.startsWith("customer_business_") &&
      !t.table.startsWith("customer_grant_") &&
      !t.table.startsWith("customer_access_"),
  );
  const grantData = {
    customer: account.id,
    targetKind: "inquiry" as const,
    inquiry: inquiry.id,
    capability: "view" as const,
    revision: 1,
  };
  await assert.rejects(
    () =>
      payload.create({
        collection: "customer-business-grants",
        data: grantData,
        overrideAccess: true,
      }),
    /专用授权服务/,
  );
  await assert.rejects(
    () =>
      payload.create({
        collection: "customer-business-grants",
        data: grantData,
        context: { customerAccessWriteToken: "forged" },
      }),
    /专用授权服务/,
  );
  const unknownGrant = { ...grantData, active: true };
  await assert.rejects(
    () =>
      payload.create({
        collection: "customer-business-grants",
        data: unknownGrant,
        context: trusted,
      }),
    /未定义字段/,
  );
  const grant = await payload.create({
    collection: "customer-business-grants",
    data: grantData,
    context: trusted,
  });
  const caseGrant = await payload.create({
    collection: "customer-business-grants",
    context: trusted,
    data: {
      customer: account.id,
      targetKind: "service-case",
      serviceCase: serviceCase.id,
      capability: "confirm-quote",
      revision: 1,
    },
  });
  await assert.rejects(() =>
    pool.query(
      `UPDATE customer_business_grants SET inquiry_id=${inquiry.id} WHERE id=${caseGrant.id}`,
    ),
  );
  await assert.rejects(() =>
    pool.query(
      `INSERT INTO customer_business_grants(customer_id,target_kind,service_case_id,capability,revision) VALUES(${account.id},'service-case',${serviceCase.id},'confirm-quote',1)`,
    ),
  );
  const sourceData = {
    grant: grant.id,
    kind: "independent" as const,
    evidence: "Fictional identity evidence",
    reason: "Fictional grant reason",
    createdBy: admin.id,
    grantedAt: new Date().toISOString(),
  };
  await assert.rejects(
    () => payload.create({ collection: "customer-grant-sources", data: sourceData }),
    /专用授权服务/,
  );
  const unknownSource = { ...sourceData, active: true };
  await assert.rejects(
    () =>
      payload.create({
        collection: "customer-grant-sources",
        data: unknownSource,
        context: trusted,
      }),
    /未定义字段/,
  );
  const source = await payload.create({
    collection: "customer-grant-sources",
    data: sourceData,
    context: trusted,
  });
  const immutableBefore = await databaseFingerprints(pool);
  await assert.rejects(() =>
    payload.update({
      collection: "customer-grant-sources",
      id: source.id,
      context: trusted,
      data: { evidence: { id: source.evidence, injected: "overwrite" } as unknown as string },
    }),
  );
  assert.deepEqual(await databaseFingerprints(pool), immutableBefore);
  await assert.rejects(
    () =>
      payload.update({
        collection: "customer-grant-sources",
        id: source.id,
        context: trusted,
        data: { evidence: "Replaced historical evidence" },
      }),
    /不可修改/,
  );
  await assert.rejects(() =>
    payload.update({
      collection: "customer-grant-sources",
      id: source.id,
      context: trusted,
      data: { revokedAt: new Date().toISOString() },
    }),
  );
  await payload.update({
    collection: "customer-grant-sources",
    id: source.id,
    context: trusted,
    data: {
      revokedBy: admin.id,
      revokedAt: new Date().toISOString(),
      revocationReason: "Fictional revoke reason",
    },
  });
  await assert.rejects(
    () =>
      payload.update({
        collection: "customer-grant-sources",
        id: source.id,
        context: trusted,
        data: { revokedBy: null, revokedAt: null, revocationReason: null },
      }),
    /不可修改/,
  );
  await assert.rejects(
    () => payload.delete({ collection: "customer-grant-sources", id: source.id, context: trusted }),
    /不可删除/,
  );
  for (const statement of [
    `UPDATE customer_business_grants SET revision=0 WHERE id=${grant.id}`,
    `UPDATE customer_business_grants SET revision=1.5 WHERE id=${grant.id}`,
    `UPDATE customer_business_grants SET revision='NaN' WHERE id=${grant.id}`,
    `UPDATE customer_business_grants SET capability='confirm-quote' WHERE id=${grant.id}`,
    `UPDATE customer_business_grants SET inquiry_id=NULL WHERE id=${grant.id}`,
    `UPDATE customer_business_grants SET target_kind='service-case' WHERE id=${grant.id}`,
    `UPDATE customer_business_grants SET customer_id=2147483647 WHERE id=${grant.id}`,
    `UPDATE customer_business_grants SET created_at='infinity' WHERE id=${grant.id}`,
    `INSERT INTO customer_business_grants(customer_id,target_kind,inquiry_id,capability,revision) VALUES(${account.id},'inquiry',${inquiry.id},'view',1)`,
    `UPDATE customer_grant_sources SET revoked_by_id=NULL WHERE id=${source.id}`,
    `UPDATE customer_grant_sources SET kind='crm-link' WHERE id=${source.id}`,
    `UPDATE customer_grant_sources SET evidence='short' WHERE id=${source.id}`,
    `UPDATE customer_grant_sources SET evidence=repeat(chr(9),10) WHERE id=${source.id}`,
    `UPDATE customer_grant_sources SET reason=repeat(chr(160),10) WHERE id=${source.id}`,
    `UPDATE customer_grant_sources SET revocation_reason=repeat(chr(65279),10) WHERE id=${source.id}`,
    `UPDATE customer_grant_sources SET granted_at='infinity' WHERE id=${source.id}`,
  ])
    await assert.rejects(() => pool.query(statement));
  const cutoverData = {
    customer: account.id,
    revision: 1,
    kind: "native" as const,
    appliedAt: new Date().toISOString(),
    baselineDigest: "a".repeat(64),
    coverage: [],
    reviewCases: [],
  };
  await assert.rejects(
    () => payload.create({ collection: "customer-access-cutovers", data: cutoverData }),
    /专用授权服务/,
  );
  const unknownCutover = { ...cutoverData, active: true };
  await assert.rejects(
    () =>
      payload.create({
        collection: "customer-access-cutovers",
        data: unknownCutover,
        context: trusted,
      }),
    /未定义字段/,
  );
  const cutover = await payload.create({
    collection: "customer-access-cutovers",
    data: cutoverData,
    context: trusted,
  });
  const operationKey = randomUUID();
  const receiptData = {
    principalKind: "staff" as const,
    staff: admin.id,
    operationKey,
    key: `staff:${admin.id}:${operationKey}`,
    action: "grant",
    inputDigest: "b".repeat(64),
    epoch: "c".repeat(64),
    result: { changedCount: 1 },
  };
  await assert.rejects(
    () => payload.create({ collection: "customer-access-receipts", data: receiptData }),
    /专用授权服务/,
  );
  const unknownReceipt = { ...receiptData, active: true };
  await assert.rejects(
    () =>
      payload.create({
        collection: "customer-access-receipts",
        data: unknownReceipt,
        context: trusted,
      }),
    /未定义字段/,
  );
  const receipt = await payload.create({
    collection: "customer-access-receipts",
    data: receiptData,
    context: trusted,
  });
  await assert.rejects(
    () =>
      payload.update({
        collection: "customer-access-receipts",
        id: receipt.id,
        data: { result: { changedCount: 9 } },
        context: trusted,
      }),
    /不可修改/,
  );
  for (const statement of [
    `UPDATE customer_access_cutovers SET kind='import' WHERE id=${cutover.id}`,
    `UPDATE customer_access_cutovers SET coverage='{}' WHERE id=${cutover.id}`,
    `UPDATE customer_access_cutovers SET review_cases='[1]' WHERE id=${cutover.id}`,
    `UPDATE customer_access_cutovers SET baseline_digest='bad' WHERE id=${cutover.id}`,
    `UPDATE customer_access_receipts SET customer_id=${account.id} WHERE id=${receipt.id}`,
    `UPDATE customer_access_receipts SET operation_key='invalid' WHERE id=${receipt.id}`,
    `UPDATE customer_access_receipts SET key='wrong-principal' WHERE id=${receipt.id}`,
    `UPDATE customer_access_receipts SET input_digest='bad' WHERE id=${receipt.id}`,
    `DELETE FROM customer_accounts WHERE id=${account.id}`,
    `DELETE FROM customer_business_grants WHERE id=${grant.id}`,
  ])
    await assert.rejects(() => pool.query(statement));
  const unicodeSource = await payload.create({
    collection: "customer-grant-sources",
    context: trusted,
    data: { ...sourceData, evidence: "𠀀".repeat(2000), reason: "\t𠀀𠀀𠀀𠀀𠀀𠀀𠀀𠀀𠀀𠀀\u00a0" },
  });
  assert.equal(unicodeSource.evidence, "𠀀".repeat(2000));
  assert.equal(unicodeSource.reason, "𠀀".repeat(10));
  await assert.rejects(() =>
    payload.create({
      collection: "customer-grant-sources",
      context: trusted,
      data: { ...sourceData, evidence: "𠀀".repeat(5) },
    }),
  );
  const privateTables = [
    "customer-business-grants",
    "customer-grant-sources",
    "customer-access-cutovers",
    "customer-access-receipts",
  ] as const;
  for (const slug of privateTables) {
    const cfg = payload.config.collections.find((c) => c.slug === slug)!;
    assert.equal(cfg.endpoints, false);
    assert.equal(cfg.graphQL, false);
    assert.equal(Boolean(cfg.versions), false);
    const versions = await pool.query("SELECT to_regclass($1) AS name", [
      `_${slug.replaceAll("-", "_")}_v`,
    ]);
    assert.equal(versions.rows[0].name, null);
    await assert.rejects(() => payload.find({ collection: slug, overrideAccess: false }), {
      status: 403,
    });
  }
  await assert.rejects(() => migrate(down), /Preserve customer business access history/);
  const before = await databaseFingerprints(pool);
  assert.deepEqual(
    await databaseFingerprints(pool, old),
    old,
    "existing business tables unchanged",
  );
  assert.deepEqual(await databaseFingerprints(pool), before, "read checks must not write");
  console.log(
    "PASS customer access schema: migration, real SQL constraints, private writes and historical immutability",
  );
}
try {
  await testCustomerAccessSchema(p);
} finally {
  await p.destroy();
}

process.exit(0);

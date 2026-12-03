import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { legacySourceDigest } from "../../src/server/customer/access-preview";
import { legacyCoverageComplete, readCoverage } from "../../src/server/customer/access-coverage";
import { assertCutoverTransaction } from "../../src/server/customer/access-cutover-input";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { supportTransaction } from "../../src/server/support/service";
import { executeSQL } from "../../src/server/db-types";
import { customerAccessReleased } from "../../src/server/customer/access-release";
import type { ImportedCoverage } from "../../src/server/customer/access-types";
import { databaseFingerprints } from "./database-fingerprints";

export async function testCutoverFoundation(p: Payload): Promise<void> {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const context = { customerAccessWriteToken };
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional foundation admin",
      email: `${randomUUID()}@example.invalid`,
      password: randomUUID(),
      role: "admin",
      active: true,
    },
  });
  // Guarded fixture construction only; no application/cutover product service exists in B2a.
  const fixture = async (withCase: boolean, duplicate: boolean) => {
    const customer = await p.create({
      collection: "customer-accounts",
      data: {
        email: `${randomUUID()}@example.invalid`,
        active: true,
        verifiedAt: new Date().toISOString(),
      },
    });
    const inquiry = await p.create({
      collection: "inquiries",
      req: { user: { ...admin, collection: "staff" } },
      data: {
        reference: randomUUID(),
        requestKey: randomUUID(),
        contentHash: randomUUID(),
        name: "Fictional foundation",
        email: "foundation@example.invalid",
        categories: ["business"],
        city: "Shanghai",
        status: "new",
      },
    });
    const serviceCase = withCase
      ? await p.create({
          collection: "service-cases",
          data: {
            inquiry: inquiry.id,
            title: "Fictional historical case",
            stage: "received",
            revision: 1,
          },
        })
      : null;
    const marker = await p.create({
      collection: "customer-access-cutovers",
      context,
      data: {
        customer: customer.id,
        kind: "import",
        revision: 1,
        appliedBy: admin.id,
        appliedAt: new Date().toISOString(),
        baselineDigest: "a".repeat(64),
        coverage: [],
        reviewCases: serviceCase ? [serviceCase.id] : [],
      },
    });
    const view = await p.create({
      collection: "customer-business-grants",
      context,
      data: {
        customer: customer.id,
        targetKind: "inquiry",
        inquiry: inquiry.id,
        capability: "view",
        revision: 1,
      },
    });
    const caseView = serviceCase
      ? await p.create({
          collection: "customer-business-grants",
          context,
          data: {
            customer: customer.id,
            targetKind: "service-case",
            serviceCase: serviceCase.id,
            capability: "view",
            revision: 1,
          },
        })
      : null;
    const coverage: ImportedCoverage[] = [];
    const links = [];
    for (let i = 0; i < (duplicate ? 2 : 1); i++) {
      const link = await p.create({
        collection: "customer-inquiry-links",
        data: {
          customer: customer.id,
          inquiry: inquiry.id,
          verifiedBy: admin.id,
          verificationReason: "Fictional original identity evidence",
          verifiedAt: new Date().toISOString(),
          active: true,
          dedupe: randomUUID(),
        },
      });
      links.push(link);
      const sourceIDs: number[] = [];
      for (const slot of [view, ...(caseView ? [caseView] : [])]) {
        const source = await p.create({
          collection: "customer-grant-sources",
          context,
          data: {
            grant: slot.id,
            kind: "legacy-import",
            legacyLink: link.id,
            cutover: marker.id,
            evidence: link.verificationReason,
            reason: "Fictional foundation coverage fixture",
            createdBy: admin.id,
            grantedAt: new Date().toISOString(),
          },
        });
        sourceIDs.push(source.id);
      }
      coverage.push({
        legacyLinkID: link.id,
        sourceDigest: legacySourceDigest(link),
        inquiryID: inquiry.id,
        caseIDs: serviceCase ? [serviceCase.id] : [],
        conversationID: null,
        messageState: "unavailable",
        sourceIDs,
      });
    }
    await p.update({
      collection: "customer-access-cutovers",
      id: marker.id,
      context,
      data: { coverage },
    });
    return { customer, inquiry, serviceCase, marker, links, coverage };
  };
  const f = await fixture(true, true);
  const complete = (id: number) =>
    accessTransaction(p, "read", (req) => legacyCoverageComplete(p, id, req));
  const before = await databaseFingerprints(pool);
  assert.deepEqual(readCoverage(f.coverage), f.coverage);
  for (const link of f.links) assert.equal(await complete(link.id), true);
  assert.equal(await complete(2147483647), false);
  assert.deepEqual(await databaseFingerprints(pool), before);
  for (const broken of [
    null,
    {},
    [{ ...f.coverage[0], extra: true }],
    [{ ...f.coverage[0], sourceDigest: "bad" }],
    [{ ...f.coverage[0], sourceIDs: [f.coverage[0].sourceIDs[0]] }],
    [{ ...f.coverage[0], caseIDs: [1, 1] }],
    [f.coverage[0], f.coverage[0]],
    [{ ...f.coverage[0], sourceIDs: [2147483646, 2147483647] }],
  ]) {
    await pool.query("UPDATE customer_access_cutovers SET coverage=$1::jsonb WHERE id=$2", [
      JSON.stringify(Array.isArray(broken) ? broken : []),
      f.marker.id,
    ]);
    const snapshot = await databaseFingerprints(pool);
    assert.equal(await complete(f.links[0].id), false);
    assert.deepEqual(await databaseFingerprints(pool), snapshot);
  }
  await pool.query("UPDATE customer_access_cutovers SET coverage=$1::jsonb WHERE id=$2", [
    JSON.stringify(f.coverage),
    f.marker.id,
  ]);
  const sourceID = f.coverage[0].sourceIDs[0];
  await pool.query("UPDATE customer_grant_sources SET legacy_link_id=$1 WHERE id=$2", [
    f.links[1].id,
    sourceID,
  ]);
  assert.equal(await complete(f.links[0].id), false);
  assert.equal(await complete(f.links[1].id), false);
  await pool.query("UPDATE customer_grant_sources SET legacy_link_id=$1 WHERE id=$2", [
    f.links[0].id,
    sourceID,
  ]);
  await p.update({
    collection: "customer-grant-sources",
    id: sourceID,
    context,
    data: {
      revokedBy: admin.id,
      revokedAt: new Date().toISOString(),
      revocationReason: "Fictional legitimate later revocation",
    },
  });
  assert.equal(await complete(f.links[0].id), true);
  await pool.query("UPDATE customer_inquiry_links SET verification_reason=$1 WHERE id=$2", [
    "Fictional drifted original history",
    f.links[0].id,
  ]);
  assert.equal(await complete(f.links[0].id), false);
  await pool.query("UPDATE customer_inquiry_links SET verification_reason=$1 WHERE id=$2", [
    f.links[0].verificationReason,
    f.links[0].id,
  ]);
  assert.equal(await complete(f.links[0].id), true);
  const later = await fixture(false, false);
  await p.create({
    collection: "service-cases",
    data: {
      inquiry: later.inquiry.id,
      title: "Fictional new case after coverage",
      stage: "received",
      revision: 1,
    },
  });
  assert.equal(
    await complete(later.links[0].id),
    true,
    "new case does not change historical coverage",
  );
  const legacy = await p.create({
    collection: "customer-accounts",
    data: {
      email: `${randomUUID()}@example.invalid`,
      active: true,
      verifiedAt: new Date().toISOString(),
    },
  });
  const unconverted = await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: legacy.id,
      inquiry: f.inquiry.id,
      verifiedBy: admin.id,
      verificationReason: "Fictional unconverted other account",
      verifiedAt: new Date().toISOString(),
      active: true,
      dedupe: randomUUID(),
    },
  });
  assert.equal(await complete(unconverted.id), false);
  const { testCutoverCoverageReview } = await import("./customer-cutover-coverage-review");
  await testCutoverCoverageReview(
    p,
    f.links[0].id,
    f.marker.id,
    later.marker.id,
    later.coverage[0].sourceIDs[0],
    admin.id,
  );
  const conversation = await p.create({
    collection: "support-conversations",
    data: {
      visitorHash: randomUUID(),
      startKey: randomUUID(),
      locale: "en",
      mode: "human",
      status: "open",
      revision: 1,
      aiRevision: 1,
      inquiryLinks: [],
    },
  });
  const wait = async (lock: number) => {
    const deadline = Date.now() + 10000;
    while (
      !(
        await pool.query(
          "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=$1 AND NOT granted " +
            "AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
          [lock],
        )
      ).rowCount
    ) {
      assert.ok(Date.now() < deadline, `expected real waiter ${lock}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  const fence = await pool.connect();
  let writer: Promise<unknown> | undefined;
  let applying: Promise<unknown> | undefined;
  try {
    await fence.query("SELECT pg_advisory_lock(726281)");
    applying = accessTransaction(p, "cutover", (req) => assertCutoverTransaction(p, req));
    const settled = applying.then(
      () => ({ ok: true }),
      (error) => ({ error }),
    );
    await wait(726281);
    assert.ok(
      (
        await pool.query(
          "SELECT 1 FROM pg_locks held JOIN pg_locks waiting ON held.pid=waiting.pid WHERE held.objid=726280 AND held.granted AND waiting.objid=726281 AND NOT waiting.granted",
        )
      ).rowCount,
    );
    writer = supportTransaction(p, (req) =>
      p.update({
        collection: "support-conversations",
        id: conversation.id,
        req,
        data: { inquiryLinks: [{ reference: f.inquiry.reference }] },
      }),
    );
    await wait(726280);
    await fence.query("SELECT pg_advisory_unlock_all()");
    assert.deepEqual(await settled, { ok: true });
    await writer;
  } finally {
    await fence.query("SELECT pg_advisory_unlock_all()");
    fence.release();
    await applying?.catch(() => undefined);
    await writer?.catch(() => undefined);
  }
  let pending!: Promise<void>;
  await supportTransaction(p, async () => {
    pending = accessTransaction(p, "cutover", (req) => assertCutoverTransaction(p, req));
    await wait(726280);
    const rows = await pool.query(
      "SELECT 1 FROM pg_locks held JOIN pg_locks waiting ON held.pid=waiting.pid WHERE held.objid=726281 AND held.granted AND waiting.objid=726280 AND NOT waiting.granted",
    );
    assert.equal(rows.rowCount, 0, "cutover must not acquire business lock before support lock");
    await accessTransaction(p, "read", async (req) => {
      const result = await executeSQL(
        p,
        (await req.transactionID)!,
        sql`SHOW transaction_read_only`,
      );
      assert.ok(JSON.stringify(result).includes('"on"'));
    });
  });
  await pending;
  assert.equal(await customerAccessReleased(p), false);
  console.log(
    "PASS B2a PG: immutable ownership, source revocation, source drift, unmapped account, later cases, four locks and support/business ordering",
  );
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import {
  businessCustomer,
  businessCase,
  businessGrant,
} from "../helpers/customer-business-fixture";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { customerRead } from "../../src/server/customer/service";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const admin = await p.create({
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
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  const customer = await businessCustomer(p),
    other = await businessCustomer(p);
  const f = await businessCase(p, admin),
    hidden = await businessCase(p, admin);
  await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const initial = await databaseFingerprints(pool);
  const summary = await customerRead(p, customer.identity);
  assert.deepEqual(
    summary,
    {
      authenticated: true,
      track: "v1",
      customerID: customer.account.id,
      email: customer.account.email,
    },
    "v1 must return authentication summary without legacy aggregates",
  );
  assert.deepEqual(await databaseFingerprints(pool), initial);
  const { readAccessInquiries, readAccessMessages } =
    await import("../../src/server/customer/access-projection");
  const query = { page: 1, limit: 100 };
  const messages = () => readAccessMessages(p, customer.identity, f.inquiry.id, query);
  assert.equal(
    (await readAccessInquiries(p, customer.identity, query)).totalDocs,
    0,
    "case view does not imply inquiry view",
  );
  await assert.rejects(messages, { status: 404 });
  await assert.rejects(() => readAccessMessages(p, customer.identity, hidden.inquiry.id, query), {
    status: 404,
  });
  const access = await businessGrant(p, admin, customer.account.id, "inquiry", f.inquiry.id);
  const conversation = await p.create({
    collection: "support-conversations",
    data: {
      visitorHash: randomUUID(),
      startKey: randomUUID(),
      locale: "zh",
      mode: "human",
      status: "open",
      revision: 1,
      aiRevision: 1,
      inquiryLinks: [{ reference: f.inquiry.reference }],
      summary: "SECRET CONVERSATION",
    },
  });
  const link = await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: customer.account.id,
      inquiry: f.inquiry.id,
      conversation: conversation.id,
      verifiedBy: admin.id,
      verificationReason: "Fictional legacy locator",
      verifiedAt: new Date().toISOString(),
      active: false,
      dedupe: randomUUID(),
    },
  });
  const expected: number[] = [];
  for (let n = 0; n < 201; n++) {
    const m = await p.create({
      collection: "support-messages",
      data: {
        conversation: conversation.id,
        dedupe: randomUUID(),
        author: "staff",
        visibility: "public",
        text: `Public ${n}`,
        citations: { secret: "SECRET CITATION" },
      },
    });
    expected.push(m.id);
  }
  await p.create({
    collection: "support-messages",
    data: {
      conversation: conversation.id,
      dedupe: randomUUID(),
      author: "staff",
      visibility: "internal",
      text: "SECRET INTERNAL",
    },
  });
  await pool.query(
    "UPDATE support_messages SET created_at='2026-01-01T00:00:00Z' WHERE conversation_id=$1",
    [conversation.id],
  );
  const inquiryIDs = [f.inquiry.id];
  for (let n = 0; n < 100; n++) {
    const q = await p.create({
      collection: "inquiries",
      req: { user: { ...admin, collection: "staff" } },
      data: {
        reference: randomUUID(),
        requestKey: randomUUID(),
        contentHash: randomUUID(),
        name: "SECRET NAME",
        email: "fictional@example.invalid",
        categories: ["business"],
        city: "Shanghai",
        status: "new",
      },
    });
    inquiryIDs.push(q.id);
    await businessGrant(p, admin, customer.account.id, "inquiry", q.id);
  }
  for (let n = 0; n < 101; n++)
    await p.create({
      collection: "workflow-customer-notifications",
      data: {
        customer: customer.account.id,
        inquiry: f.inquiry.id,
        key: randomUUID(),
        type: "case-stage",
        title: `Public notice ${n}`,
      },
    });
  await p.create({
    collection: "workflow-customer-notifications",
    data: {
      customer: customer.account.id,
      inquiry: hidden.inquiry.id,
      key: randomUUID(),
      type: "case-stage",
      title: "SECRET NOTICE",
    },
  });
  const before = await databaseFingerprints(pool);
  const first = await readAccessInquiries(p, customer.identity, query),
    last = await readAccessInquiries(p, customer.identity, { page: 2, limit: 100 });
  assert.equal(first.totalDocs, 101);
  assert.equal(first.hasMore, true);
  assert.equal(last.hasMore, false);
  assert.deepEqual(
    [...first.docs, ...last.docs].map((q) => q.id),
    inquiryIDs,
  );
  assert.equal(first.docs[0].messageState, "available");
  assert.ok(first.docs.slice(1).every((q) => q.messageState === "none"));
  assert.deepEqual(
    Object.keys(first.docs[0]).sort(),
    ["id", "reference", "status", "stage", "messageState"].sort(),
  );
  const all = [];
  for (let page = 1; page <= 3; page++) {
    const result = await readAccessMessages(p, customer.identity, f.inquiry.id, {
      page,
      limit: 100,
    });
    assert.equal(result.totalDocs, 201);
    all.push(...result.docs);
    assert.equal(result.hasMore, page < 3);
  }
  assert.deepEqual(
    all.map((m) => m.id),
    expected,
  );
  assert.deepEqual(Object.keys(all[0]).sort(), ["id", "text", "author", "createdAt"].sort());
  assert.equal(JSON.stringify([first, all]).includes("SECRET"), false);
  const notices = await customerRead(
    p,
    customer.identity,
    new URLSearchParams("resource=notifications&limit=100"),
  );
  assert.ok("totalDocs" in notices);
  assert.equal(notices.totalDocs, 101);
  const lastNotices = await customerRead(
    p,
    customer.identity,
    new URLSearchParams("resource=notifications&limit=100&page=2"),
  );
  assert.ok("docs" in lastNotices);
  assert.equal(lastNotices.docs.length, 1);
  assert.equal(new Set([...notices.docs, ...lastNotices.docs].map((n) => n.id)).size, 101);
  for (const raw of [
    "page=1",
    "resource=messages",
    "resource=bad",
    "resource=messages&inquiryID=1e0",
    "resource=messages&inquiryID=1&inquiryID=1",
    "resource=inquiries&inquiryID=1",
    "resource=inquiries&limit=101",
    "resource=inquiries&resource=messages",
    "resource=inquiries&unknown=1",
  ])
    await assert.rejects(
      () => customerRead(p, customer.identity, new URLSearchParams(raw)),
      { status: 400 },
      raw,
    );
  for (const bad of [
    { page: 0, limit: 25 },
    { page: 1, limit: 101 },
  ])
    await assert.rejects(() => readAccessInquiries(p, customer.identity, bad), { status: 400 });
  await assert.rejects(() => readAccessMessages(p, other.identity, f.inquiry.id, query), {
    status: 404,
  });
  assert.deepEqual(
    await databaseFingerprints(pool),
    before,
    "all projection reads and denials must be zero-write across all tables",
  );
  await businessGrant(p, admin, customer.account.id, "inquiry", hidden.inquiry.id);
  const deleted = await p.create({
    collection: "inquiries",
    req: { user: { ...admin, collection: "staff" } },
    data: {
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      name: "Fictional deleted",
      email: "fictional@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "new",
    },
  });
  await p.delete({ collection: "inquiries", id: deleted.id });
  await assert.rejects(() => readAccessMessages(p, customer.identity, deleted.id, query), {
    status: 404,
  });
  for (const raw of [
    [],
    null,
    {},
    [{ reference: f.inquiry.reference }, { reference: hidden.inquiry.reference }],
    [{ reference: f.inquiry.reference }, { reference: f.inquiry.reference }],
    [{ reference: f.inquiry.reference }, { reference: deleted.reference }],
    [{ reference: deleted.reference }],
    [{ reference: "NONEXISTENT-REFERENCE" }],
    [f.inquiry.reference],
    [{ reference: 42 }],
  ]) {
    await p.update({
      collection: "support-conversations",
      id: conversation.id,
      data: { inquiryLinks: raw },
    });
    const fp = await databaseFingerprints(pool);
    assert.equal(
      (await readAccessInquiries(p, customer.identity, query)).docs[0].messageState,
      "unavailable",
    );
    await assert.rejects(messages, { status: 409, message: "历史会话暂不可展示，请联系工作人员" });
    assert.deepEqual(await databaseFingerprints(pool), fp);
  }
  await p.update({
    collection: "support-conversations",
    id: conversation.id,
    data: { inquiryLinks: [{ reference: f.inquiry.reference }] },
  });
  const c2 = await p.create({
    collection: "support-conversations",
    data: {
      visitorHash: randomUUID(),
      startKey: randomUUID(),
      locale: "zh",
      mode: "human",
      status: "open",
      revision: 1,
      aiRevision: 1,
      inquiryLinks: [{ reference: f.inquiry.reference }],
    },
  });
  const l2 = await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: customer.account.id,
      inquiry: f.inquiry.id,
      conversation: c2.id,
      verifiedBy: admin.id,
      verificationReason: "Fictional duplicate locator",
      verifiedAt: new Date().toISOString(),
      active: true,
      dedupe: randomUUID(),
    },
  });
  await assert.rejects(messages, { status: 409 });
  await p.delete({ collection: "customer-inquiry-links", id: l2.id });
  await p.update({
    collection: "customer-inquiry-links",
    id: link.id,
    data: { conversation: null },
  });
  assert.equal(
    (await readAccessInquiries(p, customer.identity, query)).docs[0].messageState,
    "none",
  );
  assert.equal((await messages()).totalDocs, 0);
  await p.update({
    collection: "customer-inquiry-links",
    id: link.id,
    data: { conversation: conversation.id },
  });
  for (const mode of ["grant", "session", "account"] as const) {
    const writer = await pool.connect();
    await writer.query("BEGIN");
    await writer.query("SELECT pg_advisory_xact_lock(726281)");
    const pending = messages().then(
      (value) => ({ value, error: null }),
      (error: unknown) => ({ value: null, error }),
    );
    try {
      const deadline = Date.now() + 10000;
      while (
        !(
          await pool.query(
            "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=726281 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
          )
        ).rowCount
      ) {
        assert.ok(Date.now() < deadline, "real projection reader waits for 281");
        await new Promise((r) => setTimeout(r, 10));
      }
      if (mode === "grant")
        await writer.query(
          "UPDATE customer_grant_sources SET revoked_at=now(),revoked_by_id=$2,revocation_reason='Fictional race' WHERE id=$1",
          [access.source.id, admin.id],
        );
      if (mode === "session")
        await writer.query("UPDATE customer_sessions SET revoked_at=now() WHERE id=$1", [
          customer.session.id,
        ]);
      if (mode === "account")
        await writer.query("UPDATE customer_accounts SET active=false WHERE id=$1", [
          customer.account.id,
        ]);
      await writer.query("COMMIT");
      const fp = await databaseFingerprints(pool);
      const result = await pending;
      assert.equal((result.error as { status: number }).status, mode === "grant" ? 404 : 401);
      assert.deepEqual(await databaseFingerprints(pool), fp);
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
    }
    if (mode === "grant")
      await p.create({
        collection: "customer-grant-sources",
        context: { customerAccessWriteToken },
        data: {
          grant: access.grant.id,
          kind: "independent",
          evidence: "Fictional fresh authorization",
          reason: "Fictional regrant after race",
          createdBy: admin.id,
          grantedAt: new Date().toISOString(),
        },
      });
    if (mode === "session")
      await p.update({
        collection: "customer-sessions",
        id: customer.session.id,
        data: { revokedAt: null },
      });
    if (mode === "account")
      await p.update({
        collection: "customer-accounts",
        id: customer.account.id,
        data: { active: true },
      });
  }
  await (
    await import("../helpers/customer-projection-probes")
  ).projectionProbes(p, customer.identity, f.inquiry.id, conversation.id, f.inquiry.reference);
  const numericBefore = await databaseFingerprints(pool);
  await pool.query("UPDATE inquiries SET reference='42' WHERE id=$1", [f.inquiry.id]);
  await pool.query("UPDATE support_conversations SET inquiry_links=$2::jsonb WHERE id=$1", [
    conversation.id,
    JSON.stringify([{ reference: 42 }]),
  ]);
  try {
    await assert.rejects(
      messages,
      { status: 409 },
      "numeric JSON reference must not be coerced into a string inquiry reference",
    );
  } finally {
    await pool.query("UPDATE inquiries SET reference=$2 WHERE id=$1", [
      f.inquiry.id,
      f.inquiry.reference,
    ]);
    await pool.query("UPDATE support_conversations SET inquiry_links=$2::jsonb WHERE id=$1", [
      conversation.id,
      JSON.stringify([{ reference: f.inquiry.reference }]),
    ]);
  }
  assert.deepEqual(await databaseFingerprints(pool), numericBefore);
  await (
    await import("../helpers/customer-projection-boundaries")
  ).projectionBoundaries(p, customer.identity, f.inquiry.id, conversation.id, f.inquiry.reference);
  console.log(
    "customer access projections: summary, 101/201/101 pagination, raw relationship isolation, zero-write and real PostgreSQL lock races passed",
  );
} finally {
  await p.destroy();
}

process.exit(0);

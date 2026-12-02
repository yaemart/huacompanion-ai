import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Staff } from "../../payload-types";
import { businessCase, businessCustomer, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
export async function customerProjectionHTTP(p: Payload, admin: Staff, base: string) {
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  const customer = await businessCustomer(p),
    other = await businessCustomer(p),
    legacy = await businessCustomer(p, false);
  const f = await businessCase(p, admin);
  await businessGrant(p, admin, customer.account.id, "inquiry", f.inquiry.id);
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
    },
  });
  await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: customer.account.id,
      inquiry: f.inquiry.id,
      conversation: conversation.id,
      verifiedBy: admin.id,
      verifiedAt: new Date().toISOString(),
      verificationReason: "Fictional locator",
      active: true,
      dedupe: randomUUID(),
    },
  });
  const message = await p.create({
    collection: "support-messages",
    data: {
      conversation: conversation.id,
      dedupe: randomUUID(),
      author: "staff",
      visibility: "public",
      text: "Public message",
      citations: { secret: "SECRET" },
    },
  });
  const notice = await p.create({
    collection: "workflow-customer-notifications",
    data: {
      key: randomUUID(),
      customer: customer.account.id,
      inquiry: f.inquiry.id,
      type: "case-stage",
      title: "Public notice",
    },
  });
  const headers = { cookie: `hua-customer=${customer.token}` };
  const get = (query = "", h = headers) => fetch(base + "/api/customer" + query, { headers: h });
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const fp = await databaseFingerprints(pool);
  const summary = await get();
  assert.equal(summary.status, 200);
  assert.equal(summary.headers.get("cache-control"), "no-store");
  assert.deepEqual(await summary.json(), {
    available: false,
    authenticated: true,
    track: "v1",
    customerID: customer.account.id,
    email: customer.account.email,
  });
  const list = await get("?resource=inquiries");
  assert.equal(list.status, 200);
  const inquiries = await list.json();
  assert.equal(inquiries.limit, 25);
  assert.deepEqual(
    inquiries.docs.map((q: { id: number }) => q.id),
    [f.inquiry.id],
  );
  const messages = await get(`?resource=messages&inquiryID=${f.inquiry.id}`);
  assert.equal(messages.status, 200);
  const data = await messages.json();
  assert.deepEqual(
    data.docs.map((m: { id: number }) => m.id),
    [message.id],
  );
  assert.equal(JSON.stringify(data).includes("SECRET"), false);
  assert.equal((await (await get("?resource=notifications")).json()).totalDocs, 1);
  for (const query of [
    "?resource=bad",
    "?page=1",
    "?resource=messages",
    "?resource=messages&inquiryID=1e0",
    "?resource=messages&inquiryID=1&inquiryID=1",
    "?resource=messages&inquiryID=9007199254740992",
    "?resource=inquiries&inquiryID=1",
    "?resource=inquiries&limit=101",
    "?resource=inquiries&resource=messages",
    "?resource=inquiries&private=1",
  ]) {
    const rejected = await get(query);
    assert.equal(rejected.status, 400, query);
    assert.equal(rejected.headers.get("cache-control"), "no-store");
  }
  const post = (action: string, origin = base, id: unknown = notice.id) =>
    fetch(base + "/api/customer", {
      method: "POST",
      headers: { ...headers, origin, "content-type": "application/json" },
      body: JSON.stringify({ action, id }),
    });
  for (const id of [[notice.id], String(notice.id), null, true, {}, 0, 1.5]) {
    assert.equal(
      (await post("read-notification", base, id)).status,
      400,
      "malformed read-notification ID must not be coerced into a write",
    );
    assert.deepEqual(await databaseFingerprints(pool), fp);
  }
  const extra = await fetch(base + "/api/customer", {
    method: "POST",
    headers: { ...headers, origin: base, "content-type": "application/json" },
    body: JSON.stringify({ action: "read-notification", id: notice.id, extra: true }),
  });
  assert.equal(extra.status, 400);
  assert.deepEqual(await databaseFingerprints(pool), fp);
  const absent = await get("?resource=messages&inquiryID=2147483647");
  const absentBody = await absent.json();
  assert.equal(absent.status, 404);
  for (const id of [2147483648, Number.MAX_SAFE_INTEGER]) {
    const large = await get(`?resource=messages&inquiryID=${id}`);
    assert.equal(large.status, 404);
    assert.deepEqual(await large.json(), absentBody);
    assert.equal(large.headers.get("cache-control"), "no-store");
  }
  assert.equal((await post("unknown")).status, 400);
  assert.equal((await post("read-notification", "https://example.invalid")).status, 403);
  assert.equal(
    (
      await get(`?resource=messages&inquiryID=${f.inquiry.id}`, {
        cookie: `hua-customer=${other.token}`,
      })
    ).status,
    404,
  );
  const anon = await get("", { cookie: "" });
  assert.deepEqual(await anon.json(), { available: false, authenticated: false });
  assert.equal((await get("?resource=inquiries", { cookie: "" })).status, 401);
  const old = await get("", { cookie: `hua-customer=${legacy.token}` });
  assert.deepEqual(await old.json(), {
    available: false,
    customerID: legacy.account.id,
    track: "legacy",
    email: legacy.account.email,
    inquiries: [],
    conversations: [],
    notifications: [],
  });
  assert.deepEqual(await databaseFingerprints(pool), fp);
  await p.update({
    collection: "support-conversations",
    id: conversation.id,
    data: { inquiryLinks: [{ reference: f.inquiry.reference }, { reference: "DELETED" }] },
  });
  const shared = await get(`?resource=messages&inquiryID=${f.inquiry.id}`);
  assert.equal(shared.status, 409);
  assert.deepEqual(await shared.json(), { error: "历史会话暂不可展示，请联系工作人员" });
  await pool.query("ALTER TABLE support_messages RENAME TO d1d_messages_read_failure");
  try {
    const unavailable = await get(`?resource=messages&inquiryID=${f.inquiry.id}`);
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.headers.get("cache-control"), "no-store");
    assert.equal(JSON.stringify(await unavailable.json()).includes("support_messages"), false);
  } finally {
    await pool.query("ALTER TABLE d1d_messages_read_failure RENAME TO support_messages");
  }
  assert.equal((await post("read-notification")).status, 200);
  assert.ok(
    (await p.findByID({ collection: "workflow-customer-notifications", id: notice.id })).readAt,
  );
  await p.update({
    collection: "customer-sessions",
    id: customer.session.id,
    data: { revokedAt: new Date().toISOString() },
  });
  const revoked = await databaseFingerprints(pool);
  assert.equal((await get("?resource=inquiries")).status, 401);
  assert.deepEqual(await (await get()).json(), { available: false, authenticated: false });
  assert.equal((await post("read-notification")).status, 401);
  assert.deepEqual(await databaseFingerprints(pool), revoked);
  console.log(
    "PASS D1d actual Next HTTP: strict resources, summary/legacy contract, no-store, safe errors, shared conversation and C1 mark-read",
  );
}

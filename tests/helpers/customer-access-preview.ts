import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { createLocalReq, logoutOperation } from "payload";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import {
  previewCustomerCutover,
  readCutoverBaseline,
} from "../../src/server/customer/access-preview";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { transactionSession } from "../../src/server/db-types";
import { databaseFingerprints } from "./database-fingerprints";

export async function testCutoverPreview(
  p: Payload,
  admin: Staff,
  password: string,
  actor: StaffAccessActor,
  customerID: number,
): Promise<void> {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const run = (payload = p, id = customerID, identity = actor) =>
    previewCustomerCutover(payload, identity, id);
  const zero = async <T>(fn: () => Promise<T>): Promise<T> => {
    const before = await databaseFingerprints(pool);
    try {
      return await fn();
    } finally {
      assert.deepEqual(await databaseFingerprints(pool), before);
    }
  };
  await zero(async () => {
    await assert.rejects(() => run(p, customerID, { id: admin.id, headers: new Headers() }), {
      status: 401,
    });
    await assert.rejects(() => run(p, -1), { status: 400 });
    await assert.rejects(() => run(p, Number.MAX_SAFE_INTEGER), { status: 400 });
    await assert.rejects(() => run(p, 2147483647), { status: 404 });
  });
  for (const role of ["manager", "operations", "editor"] as const) {
    const staff = await p.create({
      collection: "staff",
      context: { allowLocalStaffSetup: true },
      data: {
        name: "Fictional unauthorized preview",
        email: `${randomUUID()}@example.invalid`,
        password,
        role,
        active: true,
      },
    });
    const login = await p.login({ collection: "staff", data: { email: staff.email, password } });
    const identity = {
      id: staff.id,
      headers: new Headers({ authorization: `JWT ${login.token}` }),
    };
    await zero(async () => {
      await assert.rejects(() => run(p, customerID, identity), { status: 403 });
      await assert.rejects(() => run(p, Number.MAX_SAFE_INTEGER, identity), { status: 403 });
    });
  }
  const inquiry = await p.create({
    collection: "inquiries",
    req: { user: { ...admin, collection: "staff" } },
    data: {
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      name: "Fictional preview",
      email: "preview@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "new",
    },
  });
  const serviceCase = await p.create({
    collection: "service-cases",
    data: {
      inquiry: inquiry.id,
      title: "Fictional preview",
      stage: "received",
      revision: 1,
    },
  });
  const conversation = await p.create({
    collection: "support-conversations",
    data: {
      visitorHash: randomUUID(),
      startKey: randomUUID(),
      locale: "en",
      mode: "human",
      status: "open",
      aiRevision: 1,
      revision: 1,
      inquiryLinks: [{ reference: inquiry.reference, key: "fictional-key" }],
    },
  });
  const link = await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: customerID,
      inquiry: inquiry.id,
      conversation: conversation.id,
      verifiedBy: admin.id,
      verificationReason: "Fictional identity history only",
      verifiedAt: new Date().toISOString(),
      active: true,
      dedupe: randomUUID(),
    },
  });
  await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: customerID,
      inquiry: inquiry.id,
      verifiedBy: admin.id,
      verificationReason: "Fictional second old source",
      verifiedAt: new Date().toISOString(),
      active: true,
      dedupe: randomUUID(),
    },
  });
  const first = await zero(() => run());
  assert.equal(first.links.length, 2);
  assert.deepEqual(first.cases, [serviceCase.id]);
  assert.deepEqual(first.reviewCases, [serviceCase.id]);
  assert.equal(first.links[0].messageState, "available");
  assert.equal(first.links[1].messageState, "unavailable");
  assert.deepEqual(first.blocked, []);
  assert.equal(JSON.stringify(first).includes("Fictional identity history"), false);
  const again = await zero(() => run());
  assert.equal(again.baselineDigest, first.baselineDigest);
  await accessTransaction(p, "read", async (req) => {
    const setting = await transactionSession(p, (await req.transactionID)!).db.execute(
      "SHOW transaction_read_only",
    );
    assert.ok(JSON.stringify(setting).includes("on"));
    assert.equal(
      (await readCutoverBaseline(p, customerID, req)).baselineDigest,
      first.baselineDigest,
    );
  });
  const change = async (sql: string, values: unknown[]) => {
    const before = await run();
    await pool.query(sql, values);
    const after = await zero(() => run());
    assert.notEqual(after.baselineDigest, before.baselineDigest);
    return after;
  };
  await change("UPDATE customer_inquiry_links SET verification_reason=$1 WHERE id=$2", [
    "Fictional changed identity evidence",
    link.id,
  ]);
  await change("UPDATE service_cases SET updated_at=updated_at+interval '1 second' WHERE id=$1", [
    serviceCase.id,
  ]);
  await change(
    "UPDATE customer_accounts SET verified_at=verified_at+interval '1 second' WHERE id=$1",
    [customerID],
  );
  const multi = await change(
    "UPDATE support_conversations SET inquiry_links=$1::jsonb WHERE id=$2",
    [
      JSON.stringify([
        { reference: inquiry.reference },
        { reference: "another-fictional-inquiry" },
      ]),
      conversation.id,
    ],
  );
  assert.equal(multi.links[0].messageState, "unavailable");
  assert.deepEqual(multi.blocked, []);
  const rawChanged = await change(
    "UPDATE support_conversations SET inquiry_links=$1::jsonb WHERE id=$2",
    [
      JSON.stringify([
        { reference: inquiry.reference, extra: "raw-value-must-be-digested" },
        { reference: "another-fictional-inquiry" },
      ]),
      conversation.id,
    ],
  );
  assert.equal(rawChanged.links[0].messageState, "unavailable");
  await pool.query("UPDATE customer_accounts SET active=false WHERE id=$1", [customerID]);
  assert.ok((await zero(() => run())).blocked.some((b) => b.code === "inactive-account"));
  await pool.query("UPDATE customer_accounts SET active=true WHERE id=$1", [customerID]);
  await pool.query("UPDATE customer_inquiry_links SET verification_reason='' WHERE id=$1", [
    link.id,
  ]);
  assert.ok((await zero(() => run())).blocked.some((b) => b.code === "invalid-source"));
  await pool.query("UPDATE customer_inquiry_links SET verification_reason=$1 WHERE id=$2", [
    "Fictional restored evidence",
    link.id,
  ]);
  const noMessages = new Proxy(p, {
    get(target, key) {
      if (key === "find")
        return ((args: Parameters<Payload["find"]>[0]) => {
          assert.notEqual(args.collection, "support-messages");
          return p.find(args);
        }) as Payload["find"];
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  await zero(() => run(noMessages));
  const brokenReference = new Proxy(p, {
    get(target, key) {
      if (key === "findByID")
        return ((args: Parameters<Payload["findByID"]>[0]) => {
          if (args.collection === "inquiries" && args.id === inquiry.id) return null;
          return p.findByID(args);
        }) as Payload["findByID"];
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const broken = await zero(() => run(brokenReference));
  assert.ok(broken.blocked.some((b) => b.code === "invalid-source"));
  assert.deepEqual(broken.links, []);
  assert.deepEqual(broken.cases, []);
  for (const raw of [null, {}, [], ["bad-link"], [{ reference: "foreign-fictional-inquiry" }]]) {
    await pool.query("UPDATE support_conversations SET inquiry_links=$1::jsonb WHERE id=$2", [
      JSON.stringify(raw),
      conversation.id,
    ]);
    const unavailable = await zero(() => run());
    assert.equal(unavailable.links[0].messageState, "unavailable");
    assert.deepEqual(unavailable.blocked, []);
  }

  const faulty = new Proxy(p, {
    get(target, key) {
      if (key === "find")
        return ((args: Parameters<Payload["find"]>[0]) => {
          if (args.collection === "customer-inquiry-links") throw Error("fictional read failure");
          return p.find(args);
        }) as Payload["find"];
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  await zero(async () => {
    await assert.rejects(() => run(faulty), /fictional read failure/);
  });
  await zero(async () => {
    const results = await Promise.all([run(), run(), run()]);
    assert.equal(new Set(results.map((r) => r.baselineDigest)).size, 1);
  });
  const { testPreviewReview } = await import("./customer-preview-review");
  await testPreviewReview(p, actor, customerID, inquiry.id, link.id, conversation.id);
  const { testPreviewCapacity } = await import("./customer-preview-capacity");
  await testPreviewCapacity(p, admin, actor, customerID, inquiry.id, serviceCase.id);
  const { customerAccessWriteToken } = await import("../../src/server/customer/access-trusted");
  await p.create({
    collection: "customer-access-cutovers",
    context: { customerAccessWriteToken },
    data: {
      customer: customerID,
      kind: "native",
      revision: 1,
      appliedAt: new Date().toISOString(),
      baselineDigest: "a".repeat(64),
      coverage: [],
      reviewCases: [],
    },
  });
  assert.ok((await zero(() => run())).blocked.some((b) => b.code === "track-conflict"));
  const fence = await pool.connect();
  try {
    await fence.query("SELECT pg_advisory_lock(726281)");
    const pending = assert.rejects(() => run(), { status: 401 });
    const deadline = Date.now() + 10000;
    while (
      !(
        await pool.query(
          "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=726281 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
        )
      ).rowCount
    ) {
      assert.ok(Date.now() < deadline, "preview must really wait on PostgreSQL");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const { user } = await p.auth({ headers: actor.headers });
    assert.ok(user);
    await logoutOperation({
      collection: p.collections.staff,
      req: await createLocalReq({ user }, p),
    });
    const before = await databaseFingerprints(pool);
    await fence.query("SELECT pg_advisory_unlock_all()");
    await pending;
    assert.deepEqual(await databaseFingerprints(pool), before);
  } finally {
    await fence.query("SELECT pg_advisory_unlock_all()");
    fence.release();
  }
  console.log(
    "PASS cutover preview: admin identity, readonly, complete digest, source integrity, message isolation and native logout race",
  );
}

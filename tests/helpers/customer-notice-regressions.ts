import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter, MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";
import { businessCase, businessCustomer, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import {
  readAccessNotifications,
  markAccessNoticeRead,
  notificationAccess,
  customerEventRecipients,
} from "../../src/server/customer/access-notifications";
import { enqueueWorkflowEvent, customerWorkflowRead } from "../../src/server/workflow/service";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { up, down } from "../../src/migrations/20261129_110000_customer_notification_targets";
export async function noticeRegressions(p: Payload, admin: Staff) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const customer = await businessCustomer(p),
    f = await businessCase(p, admin),
    other = await businessCase(p, admin);
  await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
  const make = (serviceCase: number | undefined = f.c.id) =>
    p.create({
      collection: "workflow-customer-notifications",
      data: {
        key: randomUUID(),
        customer: customer.account.id,
        inquiry: f.inquiry.id,
        serviceCase,
        type: "case-stage",
        title: "Business update",
      },
    });
  const visible: Awaited<ReturnType<typeof make>>[] = [];
  for (let i = 0; i < 101; i++) visible.push(await make());
  const old = await make(undefined);
  // Explicit undefined uses JS default; persist a true historical inquiry-only row separately.
  await p.update({
    collection: "workflow-customer-notifications",
    id: old.id,
    data: { serviceCase: null },
  });
  const inquiryNotice = old.id;
  const all: number[] = [];
  for (let page = 1; page <= 5; page++) {
    const r = await readAccessNotifications(p, customer.identity, { page, limit: 25 });
    assert.equal(r.totalDocs, 101);
    assert.equal(r.hasMore, page < 5);
    all.push(...r.docs.map((n) => n.id));
  }
  assert.deepEqual(
    all,
    visible.map((n) => n.id),
  );
  assert.equal((await customerWorkflowRead(p, customer.identity)).length, 101);
  await businessGrant(p, admin, customer.account.id, "inquiry", f.inquiry.id);
  const page = await readAccessNotifications(p, customer.identity, { page: 2, limit: 100 });
  assert.equal(page.totalDocs, 102);
  assert.deepEqual(page.docs.find((n) => n.id === inquiryNotice)?.target, {
    kind: "inquiry",
    id: f.inquiry.id,
  });
  let detailReads = 0;
  const capped = new Proxy(p, {
    get(target, key) {
      if (key !== "find") return Reflect.get(target, key);
      return async (args: Parameters<Payload["find"]>[0]) => {
        if (args.collection !== "workflow-customer-notifications") return p.find(args);
        detailReads++;
        assert.deepEqual(args.where, { id: { in: visible.slice(0, 2).map((n) => n.id) } });
        return p.find({ ...args, limit: 1 });
      };
    },
  });
  const cappedPage = await readAccessNotifications(capped, customer.identity, {
    page: 1,
    limit: 2,
  });
  assert.equal(detailReads, 2);
  assert.deepEqual(
    cappedPage.docs.map((n) => n.id),
    visible.slice(0, 2).map((n) => n.id),
  );
  const proxy = new Proxy(p, {
    get(target, key) {
      if (key !== "find") return Reflect.get(target, key);
      return async (args: Parameters<Payload["find"]>[0]) => {
        if (args.collection === "workflow-customer-notifications") throw Error("PRIVATE SQL ERROR");
        return p.find(args);
      };
    },
  });
  await assert.rejects(
    () => readAccessNotifications(proxy, customer.identity, { page: 1, limit: 25 }),
    { status: 503 },
  );
  const before = await databaseFingerprints(pool);
  await assert.rejects(
    () =>
      enqueueWorkflowEvent(p, {
        key: randomUUID(),
        type: "case-stage",
        inquiry: f.inquiry.id,
        serviceCase: other.c.id,
        title: "invalid pair",
      }),
    { status: 503 },
  );
  assert.deepEqual(await databaseFingerprints(pool), before);
  // The current schema enforces one case per inquiry. This read-response fixture exercises
  // recipient isolation for future cardinality only; it never changes SQL constraints/rows.
  const sharedInquiry = new Proxy(p, {
    get(target, key) {
      if (key !== "findByID") return Reflect.get(target, key);
      return async (args: Parameters<Payload["findByID"]>[0]) => {
        const row = await p.findByID(args);
        return args.collection === "service-cases" && Number(args.id) === other.c.id
          ? { ...row, inquiry: f.inquiry.id }
          : row;
      };
    },
  });
  assert.equal(
    (
      await accessTransaction(p, "read", (req) =>
        customerEventRecipients(
          sharedInquiry,
          {
            key: randomUUID(),
            type: "case-stage",
            inquiry: f.inquiry.id,
            serviceCase: other.c.id,
            title: "shared inquiry fixture",
          },
          req,
        ),
      )
    ).includes(customer.account.id),
    false,
  );
  // Old generic inquiry events don't turn inquiry-view into case event eligibility.
  const generic = {
    key: randomUUID(),
    type: "case-stage" as const,
    inquiry: f.inquiry.id,
    title: "Generic",
  };
  await enqueueWorkflowEvent(p, generic);
  assert.equal(
    (
      await p.count({
        collection: "workflow-customer-notifications",
        where: { key: { like: generic.key } },
      })
    ).totalDocs,
    0,
  );
  for (const collection of [
    "workflow-events",
    "workflow-customer-notifications",
    "workflow-mail-jobs",
  ] as const) {
    const failed = new Proxy(p, {
      get(target, key) {
        if (key !== "create") return Reflect.get(target, key);
        return async (args: Parameters<Payload["create"]>[0]) => {
          if (args.collection === collection) throw Error(`Injected ${collection} failure`);
          return p.create(args);
        };
      },
    });
    const snapshot = await databaseFingerprints(pool);
    await assert.rejects(() =>
      enqueueWorkflowEvent(failed, {
        key: randomUUID(),
        type: "quote-sent",
        inquiry: f.inquiry.id,
        serviceCase: f.c.id,
        title: "Rollback",
      }),
    );
    assert.deepEqual(await databaseFingerprints(pool), snapshot);
  }
  const late = await businessCustomer(p),
    key = randomUUID();
  await enqueueWorkflowEvent(p, {
    key,
    type: "quote-sent",
    inquiry: f.inquiry.id,
    serviceCase: f.c.id,
    title: "Original",
  });
  await businessGrant(p, admin, late.account.id, "service-case", f.c.id);
  const history = await databaseFingerprints(pool);
  await enqueueWorkflowEvent(p, {
    key,
    type: "quote-sent",
    inquiry: f.inquiry.id,
    serviceCase: f.c.id,
    title: "Original",
  });
  assert.deepEqual(await databaseFingerprints(pool), history);
  assert.equal(
    (await readAccessNotifications(p, late.identity, { page: 1, limit: 25 })).totalDocs,
    0,
  );
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await assert.rejects(
      () => down({ db: { execute: (s: string) => client.query(s) } } as unknown as MigrateDownArgs),
      /Preserve scoped notification history/,
    );
    await client.query("ROLLBACK");
  } finally {
    client.release();
  }
  assert.deepEqual(await databaseFingerprints(pool), history);
  // A corrupt owned reference fails closed, while another customer receives no target.
  const corrupt = await make();
  await pool.query("UPDATE workflow_customer_notifications SET service_case_id=$1 WHERE id=$2", [
    other.c.id,
    corrupt.id,
  ]);
  await assert.rejects(() => markAccessNoticeRead(p, customer.identity, corrupt.id), {
    status: 503,
  });
  assert.deepEqual(
    await accessTransaction(p, "read", (req) =>
      notificationAccess(p, late.account.id, corrupt.id, req),
    ),
    { allowed: false, target: null },
  );
  await pool.query("DELETE FROM workflow_customer_notifications WHERE id=$1", [corrupt.id]);
  // Complete recipient enumeration beyond Payload's page size, with old links deduplicated.
  const mass = await businessCase(p, admin);
  const expected: number[] = [];
  for (let i = 0; i < 101; i++) {
    const c = await businessCustomer(p);
    expected.push(c.account.id);
    await businessGrant(p, admin, c.account.id, "service-case", mass.c.id);
    if (i === 0)
      await p.create({
        collection: "customer-inquiry-links",
        data: {
          customer: c.account.id,
          inquiry: mass.inquiry.id,
          active: true,
          verificationReason: "Fictional duplicate legacy relationship",
          verifiedBy: admin.id,
          verifiedAt: new Date().toISOString(),
          dedupe: randomUUID(),
        },
      });
  }
  const massKey = randomUUID();
  await enqueueWorkflowEvent(p, {
    key: massKey,
    type: "case-stage",
    inquiry: mass.inquiry.id,
    serviceCase: mass.c.id,
    title: "Mass",
  });
  const notices = await p.find({
    collection: "workflow-customer-notifications",
    where: { key: { like: massKey } },
    depth: 0,
    limit: 200,
  });
  assert.equal(notices.totalDocs, 101);
  assert.deepEqual(
    notices.docs.map((n) => Number(n.customer)).sort((a, b) => a - b),
    expected,
  );
  await noticeRaces(p, admin);
  console.log(
    "PASS D1c C1: 101 filtered pages, old inquiry targets, no historical backfill, target isolation, failures roll back, guarded migration rollback, PostgreSQL races",
  );
}
async function noticeRaces(p: Payload, admin: Staff) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  for (const mode of ["view", "logout", "disable"] as const) {
    const customer = await businessCustomer(p),
      f = await businessCase(p, admin);
    const grant = await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
    const n = await p.create({
      collection: "workflow-customer-notifications",
      data: {
        key: randomUUID(),
        customer: customer.account.id,
        inquiry: f.inquiry.id,
        serviceCase: f.c.id,
        type: "case-stage",
        title: "Business update",
      },
    });
    let ready!: () => void, release!: () => void;
    const entered = new Promise<void>((r) => (ready = r)),
      gate = new Promise<void>((r) => (release = r));
    const writer = accessTransaction(p, "write", async (req) => {
      if (mode === "view")
        await p.update({
          collection: "customer-grant-sources",
          id: grant.source.id,
          req,
          context: { customerAccessWriteToken },
          data: {
            revokedAt: new Date().toISOString(),
            revokedBy: admin.id,
            revocationReason: "Fictional race revocation",
          },
        });
      if (mode === "logout")
        await p.update({
          collection: "customer-sessions",
          id: customer.session.id,
          req,
          data: { revokedAt: new Date().toISOString() },
        });
      if (mode === "disable")
        await p.update({
          collection: "customer-accounts",
          id: customer.account.id,
          req,
          data: { active: false },
        });
      ready();
      await gate;
    });
    await entered;
    // Observe the real lock waiter, then pause just after lock acquisition to fingerprint
    // the committed revocation before the attempted mark can read its current session.
    let readReady!: () => void, readRelease!: () => void;
    const readEntered = new Promise<void>((r) => (readReady = r)),
      readGate = new Promise<void>((r) => (readRelease = r));
    const paused = new Proxy(p, {
      get(target, key) {
        if (key !== "findByID") return Reflect.get(target, key);
        return async (args: Parameters<Payload["findByID"]>[0]) => {
          if (args.collection === "customer-sessions") {
            readReady();
            await readGate;
          }
          return p.findByID(args);
        };
      },
    });
    const mark = markAccessNoticeRead(paused, customer.identity, n.id);
    const rejected = assert.rejects(() => mark, { status: mode === "view" ? 404 : 401 });
    try {
      const deadline = Date.now() + 10000;
      while (
        !(
          await pool.query(
            "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=726281 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
          )
        ).rowCount
      ) {
        assert.ok(Date.now() < deadline, "real PostgreSQL waiter");
        await new Promise((r) => setTimeout(r, 10));
      }
      release();
      await writer;
      await readEntered;
      const before = await databaseFingerprints(pool);
      readRelease();
      await rejected;
      assert.deepEqual(await databaseFingerprints(pool), before);
    } finally {
      release();
      readRelease();
      await Promise.allSettled([writer, mark, rejected]);
    }
  }
  // The reverse order allows the already-authorized mark to commit before revocation.
  const customer = await businessCustomer(p),
    f = await businessCase(p, admin);
  const grant = await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
  const n = await p.create({
    collection: "workflow-customer-notifications",
    data: {
      key: randomUUID(),
      customer: customer.account.id,
      inquiry: f.inquiry.id,
      serviceCase: f.c.id,
      type: "case-stage",
      title: "Business update",
    },
  });
  let ready!: () => void, release!: () => void;
  const entered = new Promise<void>((r) => (ready = r)),
    gate = new Promise<void>((r) => (release = r));
  const paused = new Proxy(p, {
    get(target, key) {
      if (key !== "update") return Reflect.get(target, key);
      return async (args: Parameters<Payload["update"]>[0]) => {
        if (args.collection === "workflow-customer-notifications") {
          ready();
          await gate;
        }
        return p.update(args);
      };
    },
  });
  const mark = markAccessNoticeRead(paused, customer.identity, n.id);
  await entered;
  const revoke = accessTransaction(p, "write", (req) =>
    p.update({
      collection: "customer-grant-sources",
      id: grant.source.id,
      req,
      context: { customerAccessWriteToken },
      data: {
        revokedAt: new Date().toISOString(),
        revokedBy: admin.id,
        revocationReason: "Fictional reverse race",
      },
    }),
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
      assert.ok(Date.now() < deadline, "reverse order PostgreSQL waiter");
      await new Promise((r) => setTimeout(r, 10));
    }
  } finally {
    release();
  }
  await mark;
  await revoke;
  assert.ok((await p.findByID({ collection: "workflow-customer-notifications", id: n.id })).readAt);
  const before = await databaseFingerprints(pool);
  await assert.rejects(() => markAccessNoticeRead(p, customer.identity, n.id), { status: 404 });
  assert.deepEqual(await databaseFingerprints(pool), before);
}
export async function noticeMigrationRoundTrip(p: Payload, admin: Staff) {
  const customer = await businessCustomer(p, false),
    f = await businessCase(p, admin);
  await p.create({
    collection: "workflow-events",
    data: { key: randomUUID(), type: "quote-sent", inquiry: f.inquiry.id, title: "Historical" },
  });
  const n = await p.create({
    collection: "workflow-customer-notifications",
    data: {
      key: randomUUID(),
      customer: customer.account.id,
      inquiry: f.inquiry.id,
      type: "quote-sent",
      title: "Business update",
    },
  });
  await p.create({
    collection: "workflow-mail-jobs",
    data: { key: randomUUID(), customerNotification: n.id, status: "sent", attempts: 1 },
  });
  const pool = (p.db as unknown as PostgresAdapter).pool,
    client = await pool.connect();
  const constraints = await pool.query(
    "SELECT confdeltype FROM pg_constraint WHERE conrelid IN ('workflow_events'::regclass,'workflow_customer_notifications'::regclass) AND confrelid='service_cases'::regclass",
  );
  assert.equal(constraints.rowCount, 2);
  assert.ok(
    constraints.rows.every((r) => r.confdeltype === "r"),
    "both FKs actually RESTRICT deletion",
  );
  const before = await databaseFingerprints(pool);
  try {
    await client.query("BEGIN");
    const args = { db: { execute: (s: string) => client.query(s) } } as unknown as MigrateDownArgs &
      MigrateUpArgs;
    await down(args);
    await up(args);
    assert.deepEqual(await databaseFingerprints(client), before);
    await client.query("ROLLBACK");
  } finally {
    client.release();
  }
}

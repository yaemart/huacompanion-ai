import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import {
  executeCutoverWithinTransaction,
  legacyCoverageComplete,
} from "../../src/server/customer/access-cutover";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { previewCustomerCutover } from "../../src/server/customer/access-preview";
import { hasBusinessCapability } from "../../src/server/customer/access-read";
import { databaseFingerprints } from "./database-fingerprints";
import { cutoverFixture } from "./customer-cutover-fixture";

export async function testCutoverCases(
  p: Payload,
  admin: Staff,
  actor: StaffAccessActor,
): Promise<void> {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const run = (raw: unknown, payload = p, identity = actor) =>
    accessTransaction(p, "cutover", (req) =>
      executeCutoverWithinTransaction(payload, identity, raw, req),
    );
  const complete = (id: number) =>
    accessTransaction(p, "read", (req) => legacyCoverageComplete(p, id, req));
  const zero = async (raw: unknown, status: number) => {
    const before = await databaseFingerprints(pool);
    await assert.rejects(() => run(raw), { status });
    assert.deepEqual(await databaseFingerprints(pool), before);
  };
  const f = await cutoverFixture(p, admin, actor);
  for (const raw of [
    { ...f.command, extra: true },
    { ...f.command, action: "other" },
    { ...f.command, operationKey: "bad" },
    { ...f.command, baselineDigest: "bad" },
    { ...f.command, customerID: "1" },
    { ...f.command, reason: "short" },
    { ...f.command, confirmations: [{ caseID: f.serviceCase!.id, evidence: "short" }] },
    {
      ...f.command,
      confirmations: [
        { caseID: f.serviceCase!.id, evidence: "Fictional authority evidence" },
        { caseID: f.serviceCase!.id, evidence: "Fictional duplicate evidence" },
      ],
    },
    {
      ...f.command,
      confirmations: [{ caseID: f.serviceCase!.id, evidence: "Fictional evidence", extra: true }],
    },
  ])
    await zero(raw, 400);
  await zero({ ...f.command, expectedActorID: admin.id + 1 }, 403);
  await zero(
    {
      ...f.command,
      confirmations: [{ caseID: 2147483647, evidence: "Fictional unscoped evidence" }],
    },
    409,
  );
  const noLock = await databaseFingerprints(pool);
  await assert.rejects(
    () =>
      accessTransaction(p, "write", (req) =>
        executeCutoverWithinTransaction(p, actor, f.command, req),
      ),
    { status: 503 },
  );
  assert.deepEqual(await databaseFingerprints(pool), noLock);
  for (const collection of [
    "customer-grant-sources",
    "audit-events",
    "customer-access-receipts",
    "cutover-update",
  ]) {
    const faulty = new Proxy(p, {
      get(target, key) {
        if (key === "create")
          return ((args: Parameters<Payload["create"]>[0]) => {
            if (args.collection === collection) throw Error(`fictional ${collection} failure`);
            return p.create(args);
          }) as Payload["create"];
        if (key === "update")
          return ((args: Parameters<Payload["update"]>[0]) => {
            if (collection === "cutover-update" && args.collection === "customer-access-cutovers")
              throw Error("fictional cutover-update failure");
            return p.update(args);
          }) as Payload["update"];
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const before = await databaseFingerprints(pool);
    await assert.rejects(() => run(f.command, faulty), /fictional .* failure/);
    assert.deepEqual(await databaseFingerprints(pool), before);
  }
  f.command.confirmations = [
    { caseID: f.serviceCase!.id, evidence: "Fictional separately verified confirmation authority" },
  ];
  const applied = await run(f.command);
  assert.equal(applied.confirmedCases, 1);
  assert.deepEqual(applied.reviewCases, []);
  assert.equal(
    await accessTransaction(p, "read", (req) =>
      hasBusinessCapability(
        p,
        f.customer.id,
        { kind: "service-case", id: f.serviceCase!.id },
        "confirm-quote",
        req,
      ),
    ),
    true,
  );
  const independent = (
    await p.find({
      collection: "customer-grant-sources",
      where: { kind: { equals: "independent" } },
      pagination: false,
    })
  ).docs;
  assert.ok(independent.length >= 1);
  assert.equal(await complete(f.links[0].id), true);
  const cutover = await p.findByID({
    collection: "customer-access-cutovers",
    id: applied.cutoverID,
  });
  const original = cutover.coverage;
  const damaged = structuredClone(original) as unknown as { sourceIDs: number[] }[];
  damaged[0].sourceIDs[0] = 2147483647;
  await pool.query("UPDATE customer_access_cutovers SET coverage=$1::jsonb WHERE id=$2", [
    JSON.stringify(damaged),
    cutover.id,
  ]);
  assert.equal(await complete(f.links[0].id), false);
  await zero(f.command, 503);
  await pool.query("UPDATE customer_access_cutovers SET coverage=$1::jsonb WHERE id=$2", [
    JSON.stringify(original),
    cutover.id,
  ]);
  const receiptKey = `staff:${admin.id}:${f.command.operationKey}`;
  const saved = (
    await pool.query("SELECT result FROM customer_access_receipts WHERE key=$1", [receiptKey])
  ).rows[0].result;
  for (const bad of [
    { ...saved, importedViews: 0 },
    { ...saved, confirmedCases: 0 },
    { ...saved, reviewCases: [f.serviceCase!.id] },
    { ...saved, cutoverID: 2147483647 },
    { ...saved, extra: true },
  ]) {
    await pool.query("UPDATE customer_access_receipts SET result=$1::jsonb WHERE key=$2", [
      JSON.stringify(bad),
      receiptKey,
    ]);
    await zero(f.command, 503);
  }
  await pool.query("UPDATE customer_access_receipts SET result=$1::jsonb WHERE key=$2", [
    JSON.stringify(saved),
    receiptKey,
  ]);
  const { executeGrantWithinTransaction } =
    await import("../../src/server/customer/access-command");
  const slot = (
    await p.find({
      collection: "customer-business-grants",
      where: {
        and: [
          { customer: { equals: f.customer.id } },
          { serviceCase: { equals: f.serviceCase!.id } },
          { capability: { equals: "view" } },
        ],
      },
      pagination: false,
    })
  ).docs[0];
  await accessTransaction(p, "write", (req) =>
    executeGrantWithinTransaction(
      p,
      actor,
      {
        action: "revoke-capability",
        operationKey: randomUUID(),
        expectedActorID: admin.id,
        customerID: f.customer.id,
        target: { kind: "service-case", id: f.serviceCase!.id },
        expected: { view: slot.revision, confirm: 1 },
        capability: "view",
        reason: "Fictional lawful post-import revocation",
      },
      req,
    ),
  );
  assert.equal(
    await complete(f.links[0].id),
    true,
    "revoked imported sources remain valid historical coverage",
  );
  const afterRevocation = await databaseFingerprints(pool);
  assert.equal((await run(f.command)).replayed, true);
  assert.deepEqual(await databaseFingerprints(pool), afterRevocation);

  await pool.query("UPDATE customer_inquiry_links SET verification_reason=$1 WHERE id=$2", [
    "Fictional changed old history",
    f.links[0].id,
  ]);
  assert.equal(await complete(f.links[0].id), false);
  await pool.query("UPDATE customer_inquiry_links SET verification_reason=$1 WHERE id=$2", [
    f.links[0].verificationReason,
    f.links[0].id,
  ]);
  assert.equal(await complete(f.links[0].id), true);
  const later = await cutoverFixture(p, admin, actor, false);
  assert.equal(
    await complete(later.links[0].id),
    false,
    "another legacy account remains uncovered",
  );
  await run(later.command);
  const added = await p.create({
    collection: "service-cases",
    data: {
      inquiry: later.inquiry.id,
      title: "Fictional later case",
      stage: "received",
      revision: 1,
    },
  });
  assert.equal(await complete(later.links[0].id), true);
  assert.equal(
    await accessTransaction(p, "read", (req) =>
      hasBusinessCapability(
        p,
        later.customer.id,
        { kind: "service-case", id: added.id },
        "view",
        req,
      ),
    ),
    false,
  );
  const customer = await p.create({
    collection: "customer-accounts",
    data: {
      email: `${randomUUID()}@example.invalid`,
      active: true,
      verifiedAt: new Date().toISOString(),
    },
  });
  const preview = await previewCustomerCutover(p, actor, customer.id);
  const empty = {
    ...f.command,
    operationKey: randomUUID(),
    customerID: customer.id,
    baselineDigest: preview.baselineDigest,
    confirmations: [],
  };
  const raw = empty as Record<string, unknown>;
  delete raw.confirmations;
  const emptyResult = await run(raw);
  assert.equal(emptyResult.importedViews, 0);
  assert.equal(emptyResult.confirmedCases, 0);
  assert.deepEqual(emptyResult.reviewCases, []);
  assert.deepEqual(await run({ ...empty, confirmations: [] }), { ...emptyResult, replayed: true });
  const { down } = await import("../../src/migrations/20261129_100000_customer_business_access");
  const db = await pool.connect();
  const beforeDown = await databaseFingerprints(pool);
  try {
    await db.query("BEGIN");
    await assert.rejects(
      () =>
        down({ db: { execute: (text: string) => db.query(text) } } as unknown as Parameters<
          typeof down
        >[0]),
      /Preserve customer business access history/,
    );
  } finally {
    await db.query("ROLLBACK");
    db.release();
  }
  assert.deepEqual(await databaseFingerprints(pool), beforeDown);
  console.log(
    "PASS B2 cases: strict inputs, guards, complete rollback, explicit confirmation, malformed receipts, immutable coverage, later cases and protected down",
  );
}

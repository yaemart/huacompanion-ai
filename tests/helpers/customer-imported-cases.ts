import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { executeGrantWithinTransaction } from "../../src/server/customer/access-command";
import { executeCutoverWithinTransaction } from "../../src/server/customer/access-cutover";
import {
  previewImportedRevoke,
  executeImportedRevokeWithinTransaction,
  revokeImportedAccess,
} from "../../src/server/customer/access-imported";
import { readStaffAccess } from "../../src/server/customer/access-staff";
import { legacyCoverageComplete } from "../../src/server/customer/access-coverage";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { cutoverFixture } from "./customer-cutover-fixture";
import { databaseFingerprints } from "./database-fingerprints";
export async function importedFixture(p: Payload, admin: Staff, actor: StaffAccessActor) {
  const f = await cutoverFixture(p, admin, actor);
  await accessTransaction(p, "cutover", (req) =>
    executeCutoverWithinTransaction(p, actor, f.command, req),
  );
  const preview = await previewImportedRevoke(p, actor, f.customer.id, f.links[0].id);
  return {
    ...f,
    preview,
    revoke: {
      action: "revoke-imported-link" as const,
      customerID: f.customer.id,
      legacyLinkID: f.links[0].id,
      expectedDigest: preview.expectedDigest,
      operationKey: randomUUID(),
      expectedActorID: admin.id,
      reason: "Fictional explicitly reviewed imported revocation",
    },
  };
}
export async function importedCases(p: Payload, admin: Staff, actor: StaffAccessActor) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const f = await importedFixture(p, admin, actor);
  const apply = (raw: unknown, payload = p) =>
    accessTransaction(payload, "write", (req) =>
      executeImportedRevokeWithinTransaction(payload, actor, raw, req),
    );
  const rejected = async (call: () => Promise<unknown>, status: number) => {
    const before = await databaseFingerprints(pool);
    await assert.rejects(call, { status });
    assert.deepEqual(await databaseFingerprints(pool), before);
  };
  await rejected(() => revokeImportedAccess(p, actor, f.revoke), 503);
  await rejected(() => apply({ ...f.revoke, expectedActorID: admin.id + 10000 }), 403);
  await rejected(() => apply({ ...f.revoke, customerID: f.customer.id + 10000 }), 404);
  const grant = (capability: "view" | "confirm-quote", view: number, confirm: number) =>
    accessTransaction(p, "write", (req) =>
      executeGrantWithinTransaction(
        p,
        actor,
        {
          action: "grant",
          operationKey: randomUUID(),
          expectedActorID: admin.id,
          customerID: f.customer.id,
          target: { kind: "service-case", id: f.serviceCase!.id },
          capability,
          expected: { view, confirm },
          evidence: "Fictional independently verified representative",
          reason: "Fictional independent source retained",
          origin: { kind: "independent" },
        },
        req,
      ),
    );
  await grant("confirm-quote", 1, 0);
  await rejected(() => apply(f.revoke), 409);
  const cascade = await previewImportedRevoke(p, actor, f.customer.id, f.links[0].id);
  assert.equal(
    cascade.changedCount,
    3,
    "last imported case view includes independent confirmation cascade",
  );
  assert.equal(cascade.targets.find((t) => t.kind === "service-case")?.confirmCascades, true);
  assert.equal(cascade.targets.find((t) => t.kind === "service-case")?.confirmRemains, false);
  assert.deepEqual(cascade.targets.find((t) => t.kind === "service-case")?.revisions, {
    view: 2,
    confirm: 2,
  });
  await grant("view", 1, 1);
  await rejected(() => apply({ ...f.revoke, expectedDigest: cascade.expectedDigest }), 409);
  const latest = await previewImportedRevoke(p, actor, f.customer.id, f.links[0].id);
  assert.equal(latest.changedCount, 2, "independent view preserves independent confirmation");
  assert.equal(latest.targets.find((t) => t.kind === "service-case")?.confirmCascades, false);
  assert.equal(latest.targets.find((t) => t.kind === "service-case")?.confirmRemains, true);
  const command = { ...f.revoke, expectedDigest: latest.expectedDigest };
  for (const collection of ["audit-events", "customer-access-receipts"] as const) {
    const broken = new Proxy(p, {
      get(target, key) {
        if (key !== "create") return Reflect.get(target, key);
        return async (args: Parameters<Payload["create"]>[0]) => {
          if (args.collection === collection)
            throw new Error("Fictional imported atomic write failure");
          return p.create(args);
        };
      },
    });
    const before = await databaseFingerprints(pool);
    await assert.rejects(() => apply(command, broken), /Fictional imported atomic write failure/);
    assert.deepEqual(await databaseFingerprints(pool), before);
  }
  const result = await apply(command);
  assert.deepEqual(
    result.map((r) => ({ target: r.target, revisions: r.revisions, changedCount: r.changedCount })),
    latest.targets.map((t) => ({
      target: { kind: t.kind, id: t.id },
      revisions: (t as typeof t & { revisions: unknown }).revisions,
      changedCount: t.changedCount,
    })),
  );
  assert.equal(
    result.reduce((n, r) => n + r.changedCount, 0),
    2,
  );
  const grants = (
    await p.find({
      collection: "customer-business-grants",
      where: {
        and: [
          { customer: { equals: f.customer.id } },
          { serviceCase: { equals: f.serviceCase!.id } },
        ],
      },
      pagination: false,
    })
  ).docs;
  const independent = (
    await p.find({
      collection: "customer-grant-sources",
      where: {
        and: [{ grant: { in: grants.map((g) => g.id) } }, { kind: { equals: "independent" } }],
      },
      pagination: false,
    })
  ).docs;
  assert.equal(independent.length, 2);
  assert.ok(independent.every((s) => !s.revokedAt));
  assert.equal(
    await accessTransaction(p, "read", (req) => legacyCoverageComplete(p, f.links[0].id, req)),
    true,
  );
  const operation = (
    await p.find({
      collection: "customer-access-receipts",
      where: { operationKey: { equals: command.operationKey } },
      limit: 1,
    })
  ).docs[0];
  const original = operation.result as Record<string, unknown>;
  let deep: Record<string, unknown> = {};
  for (let n = 0; n < 40; n++) deep = { nested: deep };
  for (const invalid of [
    { ...original, foreignEmail: "fictional-canary@example.invalid" },
    { ...original, receipts: [] },
    { ...original, receipts: [deep] },
  ]) {
    await pool.query("UPDATE customer_access_receipts SET result=$2::jsonb WHERE id=$1", [
      operation.id,
      JSON.stringify(invalid),
    ]);
    try {
      await rejected(() => apply(command), 503);
    } finally {
      await pool.query("UPDATE customer_access_receipts SET result=$2::jsonb WHERE id=$1", [
        operation.id,
        JSON.stringify(original),
      ]);
    }
  }
  const inquiryGrant = (
    await p.find({
      collection: "customer-business-grants",
      where: {
        and: [{ customer: { equals: f.customer.id } }, { inquiry: { equals: f.inquiry.id } }],
      },
      limit: 1,
    })
  ).docs[0];
  for (let n = 0; n < 101; n++)
    await p.create({
      collection: "customer-grant-sources",
      context: { customerAccessWriteToken },
      data: {
        grant: inquiryGrant.id,
        kind: "independent",
        createdBy: admin.id,
        grantedAt: new Date().toISOString(),
        evidence: "Fictional source page " + n,
        reason: "Fictional independent source " + n,
      },
    });
  const beforeList = await databaseFingerprints(pool);
  const first = await readStaffAccess(
    p,
    actor,
    f.customer.id,
    { kind: "inquiry", id: f.inquiry.id },
    { page: 1, limit: 100 },
  );
  const second = await readStaffAccess(
    p,
    actor,
    f.customer.id,
    { kind: "inquiry", id: f.inquiry.id },
    { page: 2, limit: 100 },
  );
  assert.equal(first.totalDocs, 102);
  assert.equal(first.docs.length, 100);
  assert.equal(first.hasMore, true);
  assert.equal(second.docs.length, 2);
  assert.equal(second.hasMore, false);
  assert.equal(new Set([...first.docs, ...second.docs].map((r) => r.sourceID)).size, 102);
  assert.ok(first.docs.every((r) => r.grantID === inquiryGrant.id));
  assert.deepEqual(await databaseFingerprints(pool), beforeList);
  const capped = new Proxy(p, {
    get(target, key) {
      if (key !== "find") return Reflect.get(target, key);
      return (args: Parameters<Payload["find"]>[0]) =>
        p.find(
          ["customer-business-grants", "customer-grant-sources"].includes(args.collection)
            ? { ...args, limit: 1, pagination: true }
            : args,
        );
    },
  });
  const full = await previewImportedRevoke(p, actor, f.customer.id, f.links[0].id);
  assert.deepEqual(await previewImportedRevoke(capped, actor, f.customer.id, f.links[0].id), full);
  const beforeReplay = await databaseFingerprints(pool);
  assert.deepEqual(
    await apply(command),
    result.map((r) => ({ ...r, replayed: true })),
  );
  assert.deepEqual(await databaseFingerprints(pool), beforeReplay);
  console.log(
    "PASS D2b imported drift, cascade impact, independent preservation, atomic rollback, sealed receipt and 102-source pagination",
  );
}

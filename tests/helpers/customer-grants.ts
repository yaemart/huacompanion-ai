import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff, CustomerAccount, Inquiry, ServiceCase } from "../../payload-types";
import type { GrantCommand } from "../../src/lib/customer-access";
import { databaseFingerprints } from "./database-fingerprints";
import type { PostgresAdapter } from "@payloadcms/db-postgres";

export async function testCustomerGrants(
  p: Payload,
  fixture: {
    admin: Staff;
    staffPassword: string;
    c: CustomerAccount;
    other: CustomerAccount;
    q: Inquiry;
    sc: ServiceCase;
  },
) {
  const { admin, staffPassword, c, other, q, sc } = fixture;
  const { executeGrantWithinTransaction, customerGrantAction } =
    await import("../../src/server/customer/access-command");
  const { authenticateAccessStaff } = await import("../../src/server/customer/access-auth");
  const { accessTransaction } = await import("../../src/server/customer/access-transaction");
  const login = await p.login({
    collection: "staff",
    data: { email: admin.email, password: staffPassword },
  });
  const actor = await authenticateAccessStaff(
    p,
    new Headers({ authorization: `JWT ${login.token}` }),
  );
  const base = {
    operationKey: randomUUID(),
    expectedActorID: admin.id,
    customerID: c.id,
    target: { kind: "service-case" as const, id: sc.id },
    expected: { view: 1, confirm: 1 },
    reason: "fictional permission evidence",
  };
  const run = (command: GrantCommand) =>
    accessTransaction(p, "write", (req) => executeGrantWithinTransaction(p, actor, command, req));
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const zero = async (command: GrantCommand, status: number) => {
    const before = await databaseFingerprints(pool);
    await assert.rejects(() => run(command), { status });
    assert.deepEqual(await databaseFingerprints(pool), before);
  };
  const grant: GrantCommand = {
    ...base,
    action: "grant",
    capability: "view",
    evidence: base.reason,
    origin: { kind: "independent" },
  };
  await assert.rejects(() => customerGrantAction(p, actor, grant), { status: 503 });
  // One revoked independent source is historical; regrant creates a new source.
  const first = await run(grant);
  assert.deepEqual(first, {
    customerID: c.id,
    target: base.target,
    revisions: { view: 2, confirm: 1 },
    changedCount: 1,
    replayed: false,
  });
  const beforeReplay = await databaseFingerprints(pool);
  assert.deepEqual(await run(grant), { ...first, replayed: true });
  assert.deepEqual(await databaseFingerprints(pool), beforeReplay);
  await zero({ ...grant, reason: "different fictional evidence" }, 409);
  await zero({ ...base, action: "revoke-capability", capability: "view" }, 409);
  const receiptKey = `staff:${admin.id}:${grant.operationKey}`;
  for (const result of [
    {},
    { ...first, replayed: undefined, changedCount: 0 },
    { customerID: c.id, target: base.target, revisions: { view: 0, confirm: 1 }, changedCount: 1 },
    { customerID: c.id, target: base.target, revisions: first.revisions, changedCount: 2 },
    { customerID: c.id, target: base.target, revisions: grant.expected, changedCount: 1 },
    { customerID: c.id, target: base.target, revisions: { view: 2, confirm: 2 }, changedCount: 1 },
  ]) {
    const original = (
      await pool.query("SELECT result FROM customer_access_receipts WHERE key=$1", [receiptKey])
    ).rows[0].result;
    await pool.query("UPDATE customer_access_receipts SET result=$1::jsonb WHERE key=$2", [
      JSON.stringify(result),
      receiptKey,
    ]);
    await zero(grant, 503);
    await pool.query("UPDATE customer_access_receipts SET result=$1::jsonb WHERE key=$2", [
      JSON.stringify(original),
      receiptKey,
    ]);
  }
  await p.update({ collection: "customer-accounts", id: c.id, data: { active: false } });
  await zero(grant, 404);
  await p.update({ collection: "customer-accounts", id: c.id, data: { active: true } });
  await zero({ ...grant, operationKey: randomUUID(), expected: first.revisions }, 409);
  await zero(
    {
      ...grant,
      operationKey: randomUUID(),
      customerID: other.id,
      expected: { view: 0, confirm: 0 },
    },
    409,
  );
  await zero({ ...grant, operationKey: randomUUID(), expectedActorID: admin.id + 1 }, 403);
  const sources = await p.find({
    collection: "customer-grant-sources",
    pagination: false,
    depth: 0,
    where: { revokedAt: { exists: false } },
  });
  const view = await p.find({
    collection: "customer-business-grants",
    depth: 0,
    pagination: false,
    where: { and: [{ customer: { equals: c.id } }, { capability: { equals: "view" } }] },
  });
  const source = sources.docs.find(
    (s) => Number(typeof s.grant === "object" ? s.grant.id : s.grant) === view.docs[0].id,
  )!;
  await zero(
    {
      ...base,
      operationKey: randomUUID(),
      expected: first.revisions,
      action: "revoke-source",
      capability: "confirm-quote",
      sourceID: source.id,
    },
    404,
  );
  const revoked = await run({
    ...base,
    operationKey: randomUUID(),
    expected: first.revisions,
    action: "revoke-capability",
    capability: "view",
  });
  assert.deepEqual(revoked.revisions, { view: 3, confirm: 2 });
  assert.equal(revoked.changedCount, 2);
  const { hasBusinessCapability } = await import("../../src/server/customer/access-read");
  assert.equal(
    await accessTransaction(p, "read", (req) =>
      hasBusinessCapability(p, c.id, base.target, "confirm-quote", req),
    ),
    false,
  );
  await zero(
    {
      ...grant,
      operationKey: randomUUID(),
      expected: revoked.revisions,
      capability: "confirm-quote",
    },
    409,
  );
  await zero(
    {
      ...grant,
      operationKey: randomUUID(),
      target: { kind: "inquiry", id: q.id },
      expected: { view: 0, confirm: 0 },
      capability: "view",
      origin: { kind: "crm-link", linkID: 999999, linkRevision: 1 },
    },
    404,
  );
  await (
    await import("./customer-grant-cascade-replay")
  ).testGrantCascadeReplay(p, actor, c.id, q.id);
  await (
    await import("./customer-grant-atomicity")
  ).testGrantAtomicity(p, {
    admin,
    staffPassword,
    c,
    sc,
    actor,
    revisions: revoked.revisions,
  });
  await (
    await import("./customer-grant-scope")
  ).testGrantScope(p, { admin, staffPassword, c, sc, q });
  console.log(
    "PASS grant/revoke: replay, version, principal, legacy isolation, source ownership and last-view cascade",
  );
}

import { randomUUID } from "node:crypto";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { executeGrantWithinTransaction } from "../../src/server/customer/access-command";
import assert from "node:assert/strict";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { readStaffAccess } from "../../src/server/customer/access-staff";
import { businessCase, businessCustomer, businessGrant } from "./customer-business-fixture";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { databaseFingerprints } from "./database-fingerprints";
export async function grantBasisCases(p: Payload, admin: Staff, actor: StaffAccessActor) {
  const f = await businessCase(p, admin),
    other = await businessCase(p, admin),
    c = await businessCustomer(p);
  const view = await businessGrant(p, admin, c.account.id, "service-case", f.c.id);
  const confirm = await businessGrant(
    p,
    admin,
    c.account.id,
    "service-case",
    f.c.id,
    "confirm-quote",
  );
  const foreign = await businessGrant(p, admin, c.account.id, "service-case", other.c.id);
  for (const [id, revision] of [
    [view.grant.id, 7],
    [confirm.grant.id, 3],
    [foreign.grant.id, 19],
  ])
    await p.update({
      collection: "customer-business-grants",
      id,
      context: { customerAccessWriteToken },
      data: { revision },
    });
  for (let n = 0; n < 26; n++)
    await p.create({
      collection: "customer-grant-sources",
      context: { customerAccessWriteToken },
      data: {
        grant: view.grant.id,
        kind: "independent",
        evidence: "Fictional extra source evidence",
        reason: "Fictional explicit basis",
        createdBy: admin.id,
        grantedAt: new Date().toISOString(),
      },
    });
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const read = (page = 1, id = f.c.id) =>
    readStaffAccess(p, actor, c.account.id, { kind: "service-case", id }, { page, limit: 1 });
  const before = await databaseFingerprints(pool);
  for (const page of [1, 2, 29]) {
    const value = await read(page);
    assert.deepEqual(value.revisions, { view: 7, confirm: 3 });
    assert.deepEqual(value.activeSources, { view: 27, confirm: 1 });
    assert.deepEqual(value.capabilities, { view: true, confirm: true });
  }
  assert.deepEqual(await databaseFingerprints(pool), before);
  await pool.query(
    "UPDATE customer_grant_sources SET revoked_at=now(),revoked_by_id=$2,revocation_reason=$3 WHERE grant_id=$1",
    [view.grant.id, admin.id, "Fictional explicit source revocation"],
  );
  const after = await databaseFingerprints(pool),
    revoked = await read();
  assert.deepEqual(revoked.revisions, { view: 7, confirm: 3 });
  assert.deepEqual(revoked.activeSources, { view: 0, confirm: 1 });
  assert.deepEqual(revoked.capabilities, { view: false, confirm: false });
  assert.deepEqual(await databaseFingerprints(pool), after);
  await p.update({
    collection: "customer-business-grants",
    id: view.grant.id,
    context: { customerAccessWriteToken },
    data: { revision: 2147483648 },
  });
  assert.deepEqual((await read()).revisions, { view: 2147483648, confirm: 3 });
  const fresh = await businessCase(p, admin);
  const b = await databaseFingerprints(pool),
    empty = await read(1, fresh.c.id);
  assert.deepEqual(empty.revisions, { view: 0, confirm: 0 });
  assert.deepEqual(empty.activeSources, { view: 0, confirm: 0 });
  assert.deepEqual(empty.capabilities, { view: false, confirm: false });
  assert.deepEqual(await databaseFingerprints(pool), b);
  assert.notDeepEqual(after, b);
  const race = await businessCase(p, admin),
    account = await businessCustomer(p);
  const v = await businessGrant(p, admin, account.account.id, "service-case", race.c.id);
  await businessGrant(p, admin, account.account.id, "service-case", race.c.id, "confirm-quote");
  let acquired!: () => void, release!: () => void;
  const held = new Promise<void>((r) => (acquired = r)),
    gate = new Promise<void>((r) => (release = r));
  const writing = accessTransaction(p, "write", async (req) => {
    acquired();
    await gate;
    return executeGrantWithinTransaction(
      p,
      actor,
      {
        action: "revoke-source",
        expectedActorID: actor.id,
        customerID: account.account.id,
        target: { kind: "service-case", id: race.c.id },
        sourceID: v.source.id,
        capability: "view",
        expected: { view: 1, confirm: 1 },
        operationKey: randomUUID(),
        reason: "Fictional concurrent last-view revocation",
      },
      req,
    );
  });
  await held;
  let settled = false;
  const reading = readStaffAccess(
    p,
    actor,
    account.account.id,
    { kind: "service-case", id: race.c.id },
    { page: 1, limit: 1 },
  ).finally(() => (settled = true));
  try {
    const end = Date.now() + 5000;
    while (
      !(
        await pool.query(
          "SELECT 1 FROM pg_locks WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND locktype='advisory' AND classid=0 AND objid=726281 AND NOT granted",
        )
      ).rowCount
    ) {
      assert.ok(Date.now() < end, "actual staff basis read must wait behind authorization write");
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(settled, false);
  } finally {
    release();
  }
  assert.equal((await writing).changedCount, 2);
  const latest = await reading;
  assert.deepEqual(latest.revisions, { view: 2, confirm: 2 });
  assert.deepEqual(latest.activeSources, { view: 0, confirm: 0 });
  assert.deepEqual(latest.capabilities, { view: false, confirm: false });
  console.log(
    "PASS D3a2d PostgreSQL authoritative basis: pages, inactive sources retain versions, empty slots, target isolation and zero-write reads",
  );
}

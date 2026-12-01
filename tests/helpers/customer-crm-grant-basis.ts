import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { readStaffAccess } from "../../src/server/customer/access-staff";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { executeGrantWithinTransaction } from "../../src/server/customer/access-command";
import { executeSQL } from "../../src/server/db-types";
import { sql } from "@payloadcms/db-postgres";
import { businessCase, businessCustomer } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
export async function crmGrantLink(p: Payload, admin: Staff, inquiryID: number, teamID?: number) {
  const team =
    teamID ??
    (await p.create({ collection: "teams", data: { name: "Fictional CRM source team" } })).id;
  if (!teamID)
    await p.update({
      collection: "inquiries",
      id: inquiryID,
      req: { user: { ...admin, collection: "staff" } },
      data: { team },
    });
  const client = await p.create({
    collection: "crm-clients",
    data: {
      reference: randomUUID(),
      kind: "company",
      displayName: "PRIVATE CRM CLIENT NAME",
      language: "en",
      team,
      owner: admin.id,
      status: "active",
      revision: 1,
    },
  });
  const link = await p.create({
    collection: "crm-inquiry-links",
    data: {
      client: client.id,
      inquiry: inquiryID,
      active: true,
      revision: 1,
      linkedBy: admin.id,
      linkedAt: new Date().toISOString(),
      reason: "Fictional exact current association",
    },
  });
  return { client, link };
}
export async function crmGrantBasisCases(p: Payload, admin: Staff, actor: StaffAccessActor) {
  const f = await businessCase(p, admin),
    other = await businessCase(p, admin),
    customer = await businessCustomer(p);
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const target = { kind: "service-case" as const, id: f.c.id };
  const read = (page = 1, t = target, identity = actor) =>
    readStaffAccess(p, identity, customer.account.id, t, { page, limit: 1 });
  assert.equal((await read()).crmSource, null);
  const { link } = await crmGrantLink(p, admin, f.inquiry.id);
  const before = await databaseFingerprints(pool);
  for (const page of [1, 2, 99]) {
    const data = await read(page);
    assert.deepEqual(data.crmSource, { target, linkID: link.id, linkRevision: 1 });
    assert.equal(JSON.stringify(data).includes("PRIVATE CRM CLIENT NAME"), false);
  }
  assert.equal((await read(1, { ...target, id: other.c.id })).crmSource, null);
  assert.deepEqual(await databaseFingerprints(pool), before);
  let acquired!: () => void, release!: () => void;
  const held = new Promise<void>((r) => (acquired = r)),
    gate = new Promise<void>((r) => (release = r));
  const write = accessTransaction(p, "write", async (req) => {
    acquired();
    await gate;
    await executeSQL(
      p,
      (await req.transactionID)!,
      sql`UPDATE crm_inquiry_links SET active=false,revision=2,
   revoked_by_id=${admin.id},revoked_at=now(),revocation_reason='Fictional unlink' WHERE id=${link.id}`,
    );
  });
  await held;
  let settled = false;
  const reading = read().finally(() => (settled = true));
  try {
    const end = Date.now() + 5000;
    while (
      !(
        await pool.query(
          "SELECT 1 FROM pg_locks WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND objid=726281 AND NOT granted",
        )
      ).rowCount
    ) {
      assert.ok(Date.now() < end, "source read must actually wait");
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(settled, false);
  } finally {
    release();
  }
  await write;
  assert.equal((await reading).crmSource, null);
  const after = await databaseFingerprints(pool);
  await assert.rejects(
    accessTransaction(p, "write", (req) =>
      executeGrantWithinTransaction(
        p,
        actor,
        {
          action: "grant",
          expectedActorID: actor.id,
          customerID: customer.account.id,
          target,
          expected: { view: 0, confirm: 0 },
          capability: "view",
          origin: { kind: "crm-link", linkID: link.id, linkRevision: 1 },
          operationKey: randomUUID(),
          reason: "Fictional CRM grant reason",
          evidence: "Fictional scoped verification",
        },
        req,
      ),
    ),
    { status: 404 },
  );
  assert.deepEqual(await databaseFingerprints(pool), after);
  await p.update({
    collection: "crm-inquiry-links",
    id: link.id,
    data: { active: true, revision: 3, revokedBy: null, revokedAt: null, revocationReason: null },
  });
  assert.deepEqual((await read()).crmSource, { target, linkID: link.id, linkRevision: 3 });
  console.log(
    "PASS D3a2f PostgreSQL exact CRM source, pages/privacy, no link/other target, actual queued unlink and stale origin zero writes",
  );
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { AccessTarget, GrantCommand, StaffAccessActor } from "../../src/lib/customer-access";
import type { Inquiry, ServiceCase } from "../../payload-types";
import { executeGrantWithinTransaction } from "../../src/server/customer/access-command";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { hasBusinessCapability } from "../../src/server/customer/access-read";
import { databaseFingerprints } from "./database-fingerprints";
import { relationID } from "../../src/cms/access";

export async function testGrantCascadeReplay(
  p: Payload,
  actor: StaffAccessActor,
  customerID: number,
  inquiryID: number,
): Promise<void> {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const run = (command: GrantCommand) =>
    accessTransaction(p, "write", (req) => executeGrantWithinTransaction(p, actor, command, req));
  const originalInquiry = await p.findByID({ collection: "inquiries", id: inquiryID, depth: 0 });
  const { user } = await p.auth({ headers: actor.headers });
  assert.ok(user);
  for (const action of ["revoke-capability", "revoke-source"] as const) {
    const inquiry: Inquiry = await p.create({
      collection: "inquiries",
      req: { user },
      data: {
        reference: randomUUID(),
        requestKey: randomUUID(),
        contentHash: randomUUID(),
        name: "Fictional cascade replay",
        email: "cascade@example.invalid",
        categories: ["business"],
        city: "Shanghai",
        status: "new",
        team: Number(relationID(originalInquiry.team)),
        owner: Number(relationID(originalInquiry.owner)),
      },
    });
    const serviceCase: ServiceCase = await p.create({
      collection: "service-cases",
      data: {
        inquiry: inquiry.id,
        title: "Fictional cascade replay",
        stage: "received",
        revision: 1,
      },
    });
    const target: AccessTarget = { kind: "service-case", id: serviceCase.id };
    const base = {
      operationKey: randomUUID(),
      expectedActorID: actor.id,
      customerID,
      target,
      reason: "fictional cascade replay evidence",
    };
    const grant: GrantCommand = {
      ...base,
      action: "grant",
      capability: "view",
      expected: { view: 0, confirm: 0 },
      origin: { kind: "independent" },
      evidence: base.reason,
    };
    const viewed = await run(grant);
    const confirmed = await run({
      ...grant,
      operationKey: randomUUID(),
      capability: "confirm-quote",
      expected: viewed.revisions,
    });
    const removed = await run({
      ...base,
      operationKey: randomUUID(),
      action: "revoke-capability",
      capability: "confirm-quote",
      expected: confirmed.revisions,
    });
    const regranted = await run({
      ...grant,
      operationKey: randomUUID(),
      capability: "confirm-quote",
      expected: removed.revisions,
    });
    assert.deepEqual(regranted.revisions, { view: 1, confirm: 3 });
    const view = (
      await p.find({
        collection: "customer-business-grants",
        where: { serviceCase: { equals: serviceCase.id } },
        pagination: false,
        depth: 0,
      })
    ).docs.find((slot) => slot.capability === "view")!;
    const source = (
      await p.find({
        collection: "customer-grant-sources",
        where: { and: [{ grant: { equals: view.id } }, { revokedAt: { exists: false } }] },
        pagination: false,
        depth: 0,
      })
    ).docs[0];
    const command: GrantCommand = {
      ...base,
      operationKey: randomUUID(),
      capability: "view",
      expected: regranted.revisions,
      ...(action === "revoke-source" ? { action, sourceID: source.id } : { action }),
    };
    const receipt = await run(command);
    assert.deepEqual(receipt, {
      customerID,
      target,
      revisions: { view: 2, confirm: 4 },
      changedCount: 2,
      replayed: false,
    });
    for (const capability of ["view", "confirm-quote"] as const)
      assert.equal(
        await accessTransaction(p, "read", (req) =>
          hasBusinessCapability(p, customerID, target, capability, req),
        ),
        false,
      );
    const beforeReplay = await databaseFingerprints(pool);
    assert.deepEqual(await run(command), { ...receipt, replayed: true });
    assert.deepEqual(await databaseFingerprints(pool), beforeReplay);
    await assert.rejects(() => run({ ...command, reason: "different fictional request" }), {
      status: 409,
    });
    assert.deepEqual(await databaseFingerprints(pool), beforeReplay);
    const key = `staff:${actor.id}:${command.operationKey}`;
    const original = (
      await pool.query("SELECT result FROM customer_access_receipts WHERE key=$1", [key])
    ).rows[0].result;
    try {
      await pool.query("UPDATE customer_access_receipts SET result=$1::jsonb WHERE key=$2", [
        JSON.stringify({ ...original, changedCount: 1 }),
        key,
      ]);
      const beforeInvalid = await databaseFingerprints(pool);
      await assert.rejects(() => run(command), { status: 503 });
      assert.deepEqual(await databaseFingerprints(pool), beforeInvalid);
    } finally {
      await pool.query("UPDATE customer_access_receipts SET result=$1::jsonb WHERE key=$2", [
        JSON.stringify(original),
        key,
      ]);
    }
    assert.deepEqual(await databaseFingerprints(pool), beforeReplay);
    console.log(
      `PASS cascade replay ${action}: grant/revoke/regrant, two-source cascade, same-key zero writes and invalid receipt`,
    );
  }
}

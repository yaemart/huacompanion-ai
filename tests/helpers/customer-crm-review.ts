import assert from "node:assert/strict";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import { businessCase, businessCustomer } from "./customer-business-fixture";
import { crmAssociation, crmGrant } from "./customer-crm-cases";
import { cutoverFixture } from "./customer-cutover-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { crmAction } from "../../src/server/crm/service";
import { linkCustomerInquiry, customerOwnsInquiry } from "../../src/server/customer/service";
import { previewCustomerCutover } from "../../src/server/customer/access-preview";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { executeCutoverWithinTransaction } from "../../src/server/customer/access-cutover";
export async function customerCrmReview(p: Payload, admin: Staff, identity: StaffAccessActor) {
  const pool = (p.db as unknown as PostgresAdapter).pool,
    actor = { ...admin, collection: "staff" as const };
  const failures: unknown[] = [];
  const run = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      console.log(`PASS D2a review ${name}`);
    } catch (error) {
      console.error(`D2a review failed ${name}: ${String(error)}`);
      failures.push(error);
    }
  };
  await run("legacy remaining access replay", async () => {
    const f = await businessCase(p, admin),
      c = await businessCustomer(p, false),
      a = await crmAssociation(p, admin, f.inquiry.id);
    const original = await crmAction(p, actor, a.command);
    assert.equal(original.remainingIndependentAccess, false);
    await linkCustomerInquiry(p, actor, {
      inquiryID: f.inquiry.id,
      email: c.account.email,
      reason: "Fictional legacy authorization after unlink",
    });
    assert.equal(await customerOwnsInquiry(p, c.identity, f.inquiry.id), true);
    const before = await databaseFingerprints(pool),
      replay = await crmAction(p, actor, a.command);
    assert.deepEqual(replay, { ...original, remainingIndependentAccess: true });
    assert.deepEqual(await databaseFingerprints(pool), before);
  });
  for (const drift of ["inactive", "moved"] as const)
    await run(`covered source ${drift}`, async () => {
      const f = await cutoverFixture(p, admin, identity, true),
        a = await crmAssociation(p, admin, f.inquiry.id);
      f.command.baselineDigest = (
        await previewCustomerCutover(p, identity, f.customer.id)
      ).baselineDigest;
      await accessTransaction(p, "cutover", (req) =>
        executeCutoverWithinTransaction(p, identity, f.command, req),
      );
      if (drift === "inactive")
        await pool.query("UPDATE customer_inquiry_links SET active=false WHERE id=$1", [
          f.links[0].id,
        ]);
      else {
        const other = await businessCase(p, admin);
        await pool.query("UPDATE customer_inquiry_links SET inquiry_id=$2 WHERE id=$1", [
          f.links[0].id,
          other.inquiry.id,
        ]);
      }
      const before = await databaseFingerprints(pool);
      await assert.rejects(() => crmAction(p, actor, a.command), { status: 409 });
      assert.deepEqual(await databaseFingerprints(pool), before);
    });
  await run("cross-inquiry source provenance", async () => {
    const aCase = await businessCase(p, admin),
      bCase = await businessCase(p, admin),
      a = await crmAssociation(p, admin, aCase.inquiry.id),
      c = await businessCustomer(p);
    await crmGrant(p, admin, c.account.id, bCase.c.id, "view", a.command.linkID, a.linked.revision);
    await crmGrant(
      p,
      admin,
      c.account.id,
      bCase.c.id,
      "confirm-quote",
      a.command.linkID,
      a.linked.revision,
    );
    const before = await databaseFingerprints(pool);
    await assert.rejects(() => crmAction(p, actor, a.command), { status: 503 });
    assert.deepEqual(await databaseFingerprints(pool), before);
  });
  await run("all grant/source pages capped at one", async () => {
    const f = await businessCase(p, admin),
      a = await crmAssociation(p, admin, f.inquiry.id),
      c = await businessCustomer(p);
    const view = await crmGrant(
        p,
        admin,
        c.account.id,
        f.c.id,
        "view",
        a.command.linkID,
        a.linked.revision,
      ),
      confirm = await crmGrant(
        p,
        admin,
        c.account.id,
        f.c.id,
        "confirm-quote",
        a.command.linkID,
        a.linked.revision,
      );
    const capped = new Proxy(p, {
      get(target, key) {
        if (key !== "find") return Reflect.get(target, key);
        return (args: Parameters<Payload["find"]>[0]) =>
          p.find(
            ["customer-business-grants", "customer-grant-sources"].includes(args.collection)
              ? { ...args, limit: 1, pagination: true, sort: "id" }
              : args,
          );
      },
    });
    assert.equal((await crmAction(capped, actor, a.command)).remainingIndependentAccess, false);
    for (const row of [view, confirm]) {
      assert.ok(
        (await p.findByID({ collection: "customer-grant-sources", id: row.source.id })).revokedAt,
      );
      assert.equal(
        (await p.findByID({ collection: "customer-business-grants", id: row.grant.id })).revision,
        2,
      );
    }
  });
  await run("existing unlink confirmation warns about authority", async () => {
    await (await import("./customer-crm-ui-render")).crmUnlinkUI();
  });
  if (failures.length) throw new AggregateError(failures, "D2a final review regressions");
}

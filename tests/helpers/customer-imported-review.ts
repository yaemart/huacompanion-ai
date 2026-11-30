import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createLocalReq, logoutOperation, type Payload } from "payload";
import { sql, type PostgresAdapter } from "@payloadcms/db-postgres";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import { executeSQL } from "../../src/server/db-types";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { executeGrantWithinTransaction } from "../../src/server/customer/access-command";
import {
  previewImportedRevoke,
  executeImportedRevokeWithinTransaction,
} from "../../src/server/customer/access-imported";
import { readStaffAccess } from "../../src/server/customer/access-staff";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { importedFixture } from "./customer-imported-cases";
import { cutoverFixture } from "./customer-cutover-fixture";
import { businessCustomer } from "./customer-business-fixture";
import { crmAssociation } from "./customer-crm-cases";
import { databaseFingerprints } from "./database-fingerprints";
export async function importedReview(p: Payload, admin: Staff, actor: StaffAccessActor) {
  const pool = (p.db as unknown as PostgresAdapter).pool,
    failures: unknown[] = [];
  const run = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      console.log("PASS D2b review " + name);
    } catch (e) {
      failures.push(e);
      console.error("D2b review failed " + name + ": " + String(e));
    }
  };
  const f = await importedFixture(p, admin, actor),
    other = await cutoverFixture(p, admin, actor, false);
  const team = await p.create({ collection: "teams", data: { name: "Fictional receiving team" } });
  await p.update({
    collection: "inquiries",
    id: other.inquiry.id,
    req: { user: { ...admin, collection: "staff" } },
    data: { team: team.id },
  });
  const password = randomUUID(),
    manager = await p.create({
      collection: "staff",
      context: { allowLocalStaffSetup: true },
      data: {
        name: "Fictional receiving manager",
        email: randomUUID() + "@example.invalid",
        password,
        role: "manager",
        team: team.id,
        active: true,
      },
    });
  const login = await p.login({ collection: "staff", data: { email: manager.email, password } });
  const identity = {
    id: manager.id,
    headers: new Headers({ authorization: "JWT " + login.token }),
  };
  await run("moved case source evidence and totals", async () => {
    const crm = await crmAssociation(p, admin, f.inquiry.id);
    const view = (
      await p.find({
        collection: "customer-business-grants",
        where: {
          and: [
            { customer: { equals: f.customer.id } },
            { serviceCase: { equals: f.serviceCase!.id } },
          ],
        },
        limit: 1,
      })
    ).docs[0];
    const create = (kind: "independent" | "crm-link") =>
      p.create({
        collection: "customer-grant-sources",
        context: { customerAccessWriteToken },
        data: {
          grant: view.id,
          kind,
          ...(kind === "crm-link"
            ? { crmLink: crm.command.linkID, crmLinkRevision: crm.linked.revision }
            : {}),
          createdBy: admin.id,
          grantedAt: new Date().toISOString(),
          evidence:
            kind === "crm-link"
              ? "Fictional old CRM private evidence"
              : "Fictional current case evidence",
          reason: "Fictional provenance review reason",
        },
      });
    await create("crm-link");
    const own = await create("independent");
    assert.equal(
      (
        await readStaffAccess(
          p,
          actor,
          f.customer.id,
          { kind: "service-case", id: f.serviceCase!.id },
          { page: 1, limit: 25 },
        )
      ).totalDocs,
      3,
    );
    await pool.query("UPDATE service_cases SET inquiry_id=$2 WHERE id=$1", [
      f.serviceCase!.id,
      other.inquiry.id,
    ]);
    const before = await databaseFingerprints(pool);
    const result = await readStaffAccess(
      p,
      identity,
      f.customer.id,
      { kind: "service-case", id: f.serviceCase!.id },
      { page: 1, limit: 25 },
    );
    assert.equal(result.totalDocs, 1);
    assert.deepEqual(
      result.docs.map((s) => s.sourceID),
      [own.id],
    );
    assert.deepEqual(await databaseFingerprints(pool), before);
  });
  const hidden = await cutoverFixture(p, admin, actor, false);
  for (const [name, customerID, linkID] of [
    ["missing", f.customer.id, 2147483647],
    ["unconverted", hidden.customer.id, hidden.links[0].id],
    ["unconverted wrong customer", f.customer.id, hidden.links[0].id],
  ] as const)
    await run("hidden legacy preview " + name, async () => {
      const before = await databaseFingerprints(pool);
      await assert.rejects(() => previewImportedRevoke(p, identity, customerID, linkID), {
        status: 404,
      });
      assert.deepEqual(await databaseFingerprints(pool), before);
    });
  const native = await businessCustomer(p);
  for (const [name, customerID] of [
    ["native", native.account.id],
    ["legacy", other.customer.id],
    ["absent", 2147483647],
  ] as const)
    await run("unrelated customer track " + name, async () => {
      const before = await databaseFingerprints(pool);
      const page = await readStaffAccess(
        p,
        identity,
        customerID,
        { kind: "inquiry", id: other.inquiry.id },
        { page: 1, limit: 25 },
      );
      assert.deepEqual(page.docs, []);
      assert.equal(page.totalDocs, 0);
      assert.equal(page.hasMore, false);
      assert.deepEqual(await databaseFingerprints(pool), before);
    });
  await run("per-target consequences and inactive targets omitted", async () => {
    const f = await importedFixture(p, admin, actor);
    const grant = (
      kind: "inquiry" | "service-case",
      capability: "view" | "confirm-quote",
      view: number,
      confirm: number,
    ) =>
      accessTransaction(p, "write", (req) =>
        executeGrantWithinTransaction(
          p,
          actor,
          {
            action: "grant",
            operationKey: randomUUID(),
            expectedActorID: admin.id,
            customerID: f.customer.id,
            target: { kind, id: kind === "inquiry" ? f.inquiry.id : f.serviceCase!.id },
            capability,
            expected: { view, confirm },
            origin: { kind: "independent" },
            evidence: "Fictional explicit independent evidence",
            reason: "Fictional independent source placement",
          },
          req,
        ),
      );
    await grant("inquiry", "view", 1, 0);
    const a = await previewImportedRevoke(p, actor, f.customer.id, f.links[0].id);
    assert.equal(a.changedCount, 2);
    assert.equal(
      (a.targets.find((t) => t.kind === "inquiry") as unknown as { viewRemains: boolean })
        .viewRemains,
      true,
    );
    assert.equal(
      (a.targets.find((t) => t.kind === "service-case") as unknown as { viewRemains: boolean })
        .viewRemains,
      false,
    );
    const g = (
      await p.find({
        collection: "customer-business-grants",
        where: {
          and: [{ customer: { equals: f.customer.id } }, { inquiry: { equals: f.inquiry.id } }],
        },
        limit: 1,
      })
    ).docs[0];
    const source = (
      await p.find({
        collection: "customer-grant-sources",
        where: { and: [{ grant: { equals: g.id } }, { kind: { equals: "independent" } }] },
        limit: 1,
      })
    ).docs[0];
    await accessTransaction(p, "write", (req) =>
      executeGrantWithinTransaction(
        p,
        actor,
        {
          action: "revoke-source",
          operationKey: randomUUID(),
          expectedActorID: admin.id,
          customerID: f.customer.id,
          target: { kind: "inquiry", id: f.inquiry.id },
          capability: "view",
          expected: { view: 2, confirm: 0 },
          sourceID: source.id,
          reason: "Fictional shift independent viewing source",
        },
        req,
      ),
    );
    await grant("service-case", "view", 1, 0);
    const b = await previewImportedRevoke(p, actor, f.customer.id, f.links[0].id);
    assert.equal(b.changedCount, 2);
    assert.equal(
      (b.targets.find((t) => t.kind === "inquiry") as unknown as { viewRemains: boolean })
        .viewRemains,
      false,
    );
    assert.equal(
      (b.targets.find((t) => t.kind === "service-case") as unknown as { viewRemains: boolean })
        .viewRemains,
      true,
    );
    assert.notDeepEqual(a.targets, b.targets);
    const result = await accessTransaction(p, "write", (req) =>
      executeImportedRevokeWithinTransaction(
        p,
        actor,
        { ...f.revoke, expectedDigest: b.expectedDigest },
        req,
      ),
    );
    assert.equal(
      result.reduce((n, r) => n + r.changedCount, 0),
      2,
    );
    assert.deepEqual(
      (await previewImportedRevoke(p, actor, f.customer.id, f.links[0].id)).targets,
      [],
    );
  });
  await run("stale repeatable read native logout", async () => {
    const password = randomUUID(),
      staff = await p.create({
        collection: "staff",
        context: { allowLocalStaffSetup: true },
        data: {
          name: "Fictional RR D2b admin",
          email: randomUUID() + "@example.invalid",
          password,
          role: "admin",
          active: true,
        },
      });
    const login = await p.login({ collection: "staff", data: { email: staff.email, password } });
    const identity = {
      id: staff.id,
      headers: new Headers({ authorization: "JWT " + login.token }),
    };
    const f = await importedFixture(p, staff, identity);
    await accessTransaction(p, "write", (req) =>
      executeImportedRevokeWithinTransaction(p, identity, f.revoke, req),
    );
    const tx = await p.db.beginTransaction({ isolationLevel: "repeatable read" });
    assert.ok(tx);
    try {
      await executeSQL(p, tx, sql`SELECT count(*) FROM staff_sessions`);
      const user = (await p.auth({ headers: identity.headers })).user;
      assert.ok(user);
      await logoutOperation({
        collection: p.collections.staff,
        req: await createLocalReq({ user }, p),
      });
      await executeSQL(p, tx, sql`SELECT pg_advisory_xact_lock(726281)`);
      await executeSQL(p, tx, sql`SELECT pg_advisory_xact_lock(726283)`);
      await executeSQL(p, tx, sql`SELECT pg_advisory_xact_lock(726272)`);
      await assert.rejects(
        () => executeImportedRevokeWithinTransaction(p, identity, f.revoke, { transactionID: tx }),
        { status: 503 },
      );
    } finally {
      await p.db.rollbackTransaction(tx);
    }
  });
  if (failures.length) throw new AggregateError(failures, "D2b review regressions");
}

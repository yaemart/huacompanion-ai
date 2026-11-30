import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import { relationID } from "../../src/cms/access";
import { crmAction } from "../../src/server/crm/service";
import { businessCase, businessCustomer } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { cutoverFixture } from "./customer-cutover-fixture";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { executeGrantWithinTransaction } from "../../src/server/customer/access-command";
import { executeCutoverWithinTransaction } from "../../src/server/customer/access-cutover";
import { previewCustomerCutover } from "../../src/server/customer/access-preview";
import { legacyCoverageComplete } from "../../src/server/customer/access-coverage";
import { linkCustomerInquiry, revokeCustomerInquiry } from "../../src/server/customer/service";
export async function crmAssociation(p: Payload, admin: Staff, inquiryID: number) {
  const actor = { ...admin, collection: "staff" as const };
  const team = await p.create({
    collection: "teams",
    data: { name: `Fictional D2 association ${randomUUID()}` },
  });
  await p.update({
    collection: "inquiries",
    id: inquiryID,
    req: { user: actor },
    data: { team: team.id },
  });
  const c = await crmAction(p, actor, {
    action: "createClient",
    operationKey: randomUUID(),
    kind: "company",
    displayName: "Fictional D2 case",
    language: "en",
    teamID: team.id,
  });
  const linked = await crmAction(p, actor, {
    action: "linkInquiry",
    operationKey: randomUUID(),
    clientID: c.clientID,
    inquiryID,
    expectedClientRevision: 1,
    expectedLinkRevision: 0,
    reason: "Fictional reviewed association",
  });
  return {
    team,
    linked,
    command: {
      action: "revokeInquiryLink",
      operationKey: randomUUID(),
      clientID: c.clientID,
      linkID: linked.linkID!,
      expectedRevision: linked.revision,
      expectedClientRevision: linked.clientRevision!,
      reason: "Fictional dependent access revocation",
    },
  };
}
export async function crmGrant(
  p: Payload,
  admin: Staff,
  customerID: number,
  caseID: number,
  capability: "view" | "confirm-quote",
  linkID: number,
  revision: number,
) {
  const grant = await p.create({
    collection: "customer-business-grants",
    context: { customerAccessWriteToken },
    data: {
      customer: customerID,
      targetKind: "service-case",
      serviceCase: caseID,
      capability,
      revision: 1,
    },
  });
  const source = await p.create({
    collection: "customer-grant-sources",
    context: { customerAccessWriteToken },
    data: {
      grant: grant.id,
      kind: "crm-link",
      crmLink: linkID,
      crmLinkRevision: revision,
      createdBy: admin.id,
      grantedAt: new Date().toISOString(),
      evidence: "Fictional exact CRM source",
      reason: "Fictional source dependency",
    },
  });
  return { grant, source };
}
export async function customerCrmCases(
  p: Payload,
  admin: Staff,
  actor: Staff & { collection: "staff" },
  identity: StaffAccessActor,
) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const rejected = async (call: () => Promise<unknown>, status: number) => {
    const before = await databaseFingerprints(pool);
    await assert.rejects(call, { status });
    assert.deepEqual(await databaseFingerprints(pool), before);
  };
  const f = await businessCase(p, admin),
    c = await businessCustomer(p),
    link = await crmAssociation(p, admin, f.inquiry.id);
  const view = await crmGrant(
    p,
    admin,
    c.account.id,
    f.c.id,
    "view",
    link.command.linkID,
    link.linked.revision,
  );
  const confirm = await crmGrant(
    p,
    admin,
    c.account.id,
    f.c.id,
    "confirm-quote",
    link.command.linkID,
    link.linked.revision,
  );
  const independentConfirm = await p.create({
    collection: "customer-grant-sources",
    context: { customerAccessWriteToken },
    data: {
      grant: confirm.grant.id,
      kind: "independent",
      createdBy: admin.id,
      grantedAt: new Date().toISOString(),
      evidence: "Fictional explicit confirmation",
      reason: "Fictional independent confirmation",
    },
  });
  await p.update({ collection: "customer-accounts", id: c.account.id, data: { active: false } });
  const result = await crmAction(p, actor, link.command);
  assert.equal(result.remainingIndependentAccess, false);
  for (const id of [view.source.id, confirm.source.id, independentConfirm.id])
    assert.ok((await p.findByID({ collection: "customer-grant-sources", id })).revokedAt);
  for (const id of [view.grant.id, confirm.grant.id])
    assert.equal(
      (await p.findByID({ collection: "customer-business-grants", id })).revision,
      2,
      "one revision bump per slot even when view cascades selected confirmation",
    );
  await p.update({ collection: "customer-accounts", id: c.account.id, data: { active: true } });
  const rebound = await crmAction(p, actor, {
    action: "linkInquiry",
    operationKey: randomUUID(),
    clientID: link.command.clientID,
    inquiryID: f.inquiry.id,
    expectedClientRevision: result.clientRevision,
    expectedLinkRevision: result.revision,
    reason: "Fictional new CRM generation",
  });
  const nextSource = await p.create({
    collection: "customer-grant-sources",
    context: { customerAccessWriteToken },
    data: {
      grant: view.grant.id,
      kind: "crm-link",
      crmLink: rebound.linkID,
      crmLinkRevision: rebound.revision,
      createdBy: admin.id,
      grantedAt: new Date().toISOString(),
      evidence: "Fictional new CRM revision",
      reason: "Fictional rebound authorization",
    },
  });
  const stale = await p.create({
    collection: "customer-grant-sources",
    context: { customerAccessWriteToken },
    data: {
      grant: view.grant.id,
      kind: "crm-link",
      crmLink: rebound.linkID,
      crmLinkRevision: link.linked.revision,
      createdBy: admin.id,
      grantedAt: new Date().toISOString(),
      evidence: "Fictional historical revision",
      reason: "Fictional precise revision test",
    },
  });
  const beforeReplay = await databaseFingerprints(pool);
  const replay = await crmAction(p, actor, link.command);
  assert.equal(
    replay.remainingIndependentAccess,
    true,
    "replayed CRM receipt must not claim all access removed after a new grant",
  );
  assert.deepEqual(replay, { ...result, remainingIndependentAccess: true });
  assert.deepEqual(await databaseFingerprints(pool), beforeReplay);
  assert.equal(
    (await p.findByID({ collection: "customer-grant-sources", id: nextSource.id })).revokedAt,
    null,
  );
  const unlinkNext = {
    ...link.command,
    operationKey: randomUUID(),
    expectedRevision: rebound.revision,
    expectedClientRevision: rebound.clientRevision,
  };
  for (const fault of ["audit-events", "crm-operations"] as const) {
    const broken = new Proxy(p, {
      get(target, key) {
        if (key !== "create") return Reflect.get(target, key);
        return async (args: Parameters<Payload["create"]>[0]) => {
          if (
            args.collection === fault &&
            (fault !== "audit-events" || (args.data as { entity?: string }).entity === "crm")
          )
            throw new Error("Fictional D2 atomic failure");
          return p.create(args);
        };
      },
    });
    const beforeFault = await databaseFingerprints(pool);
    await assert.rejects(() => crmAction(broken, actor, unlinkNext), /Fictional D2 atomic failure/);
    assert.deepEqual(await databaseFingerprints(pool), beforeFault);
  }
  const exact = await crmAction(p, actor, unlinkNext);
  assert.equal(
    exact.remainingIndependentAccess,
    true,
    "other historical revision remains external access",
  );
  assert.ok(
    (await p.findByID({ collection: "customer-grant-sources", id: nextSource.id })).revokedAt,
  );
  assert.equal(
    (await p.findByID({ collection: "customer-grant-sources", id: stale.id })).revokedAt,
    null,
  );
  const old = await cutoverFixture(p, admin, identity, true);
  const oldCRM = await crmAssociation(p, admin, old.inquiry.id);
  await rejected(() => crmAction(p, actor, oldCRM.command), 409);
  old.command.baselineDigest = (
    await previewCustomerCutover(p, identity, old.customer.id)
  ).baselineDigest;
  const cut = await accessTransaction(p, "cutover", (req) =>
    executeCutoverWithinTransaction(p, identity, old.command, req),
  );
  const marker = await p.findByID({ collection: "customer-access-cutovers", id: cut.cutoverID });
  const capped = new Proxy(p, {
    get(target, key) {
      if (key !== "find") return Reflect.get(target, key);
      return (args: Parameters<Payload["find"]>[0]) =>
        p.find(
          args.collection === "customer-grant-sources"
            ? { ...args, limit: 1, pagination: true }
            : args,
        );
    },
  });
  assert.equal(
    await accessTransaction(p, "read", (req) =>
      legacyCoverageComplete(capped, old.links[0].id, req),
    ),
    true,
    "complete historical coverage survives an adapter source-page cap of one",
  );

  const sources = (
    await p.find({
      collection: "customer-grant-sources",
      where: { legacyLink: { equals: old.links[0].id } },
      pagination: false,
    })
  ).docs;
  for (const entry of [[], [{ legacyLinkID: old.links[0].id }]]) {
    await pool.query("UPDATE customer_access_cutovers SET coverage=$2::jsonb WHERE id=$1", [
      marker.id,
      JSON.stringify(entry),
    ]);
    await rejected(() => crmAction(p, actor, oldCRM.command), 503);
  }
  await pool.query("UPDATE customer_access_cutovers SET coverage=$2::jsonb WHERE id=$1", [
    marker.id,
    JSON.stringify(marker.coverage),
  ]);
  await pool.query(
    "UPDATE customer_inquiry_links SET verification_reason='Fictional changed historical source' WHERE id=$1",
    [old.links[0].id],
  );
  await rejected(() => crmAction(p, actor, oldCRM.command), 409);
  await pool.query("UPDATE customer_inquiry_links SET verification_reason=$2 WHERE id=$1", [
    old.links[0].id,
    old.links[0].verificationReason,
  ]);
  const imported = await crmAction(p, actor, oldCRM.command);
  assert.equal(imported.remainingIndependentAccess, true);
  assert.deepEqual(
    (
      await p.find({
        collection: "customer-grant-sources",
        where: { legacyLink: { equals: old.links[0].id } },
        pagination: false,
      })
    ).docs,
    sources,
    "CRM unlink must not infer imported authorization depends on CRM",
  );
  for (const source of sources) {
    const g = await p.findByID({
      collection: "customer-business-grants",
      id: Number(relationID(source.grant)),
    });
    await accessTransaction(p, "write", (req) =>
      executeGrantWithinTransaction(
        p,
        identity,
        {
          action: "revoke-source",
          operationKey: randomUUID(),
          expectedActorID: admin.id,
          customerID: old.customer.id,
          target: {
            kind: g.targetKind,
            id: Number(relationID(g.targetKind === "inquiry" ? g.inquiry : g.serviceCase)),
          },
          capability: "view",
          sourceID: source.id,
          expected: { view: g.revision, confirm: 0 },
          reason: "Fictional explicit old source revocation",
        },
        req,
      ),
    );
  }
  assert.equal(
    await accessTransaction(p, "read", (req) => legacyCoverageComplete(p, old.links[0].id, req)),
    true,
  );
  const oldRebound = await crmAction(p, actor, {
    action: "linkInquiry",
    operationKey: randomUUID(),
    clientID: oldCRM.command.clientID,
    inquiryID: old.inquiry.id,
    expectedClientRevision: imported.clientRevision,
    expectedLinkRevision: imported.revision,
    reason: "Fictional post-revocation association",
  });
  const afterRevoke = await crmAction(p, actor, {
    ...oldCRM.command,
    operationKey: randomUUID(),
    expectedRevision: oldRebound.revision,
    expectedClientRevision: oldRebound.clientRevision,
  });
  assert.equal(afterRevoke.remainingIndependentAccess, false);
  const native = await businessCustomer(p),
    fresh = await businessCase(p, admin);
  await rejected(
    () =>
      linkCustomerInquiry(p, actor, {
        email: native.account.email,
        inquiryID: fresh.inquiry.id,
        reason: "Fictional obsolete API must refuse v1",
      }),
    409,
  );
  await rejected(
    () =>
      revokeCustomerInquiry(p, actor, {
        email: old.customer.email,
        inquiryID: old.inquiry.id,
        reason: "Fictional old evidence must remain unchanged",
      }),
    409,
  );
  console.log(
    "PASS D2a cases: final-view cascade once, inactive-account cleanup, precise revisions, rollback, old/import coverage, revoked historical coverage and legacy API refusal",
  );
}

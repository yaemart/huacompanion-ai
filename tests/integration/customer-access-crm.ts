import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import {
  businessCustomer,
  businessCase,
  businessGrant,
} from "../helpers/customer-business-fixture";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { crmAction } from "../../src/server/crm/service";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { hasBusinessCapability } from "../../src/server/customer/access-read";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const password = randomUUID();
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional D2 admin",
      email: `${randomUUID()}@example.invalid`,
      password,
      role: "admin",
      active: true,
    },
  });
  const actor = { ...admin, collection: "staff" as const };
  const login = await p.login({ collection: "staff", data: { email: admin.email, password } });
  const identity = { id: admin.id, headers: new Headers({ authorization: `JWT ${login.token}` }) };
  const pool = (p.db as unknown as PostgresAdapter).pool;
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  const f = await businessCase(p, admin),
    customer = await businessCustomer(p);
  const team = await p.create({ collection: "teams", data: { name: "Fictional D2 team" } });
  await p.update({
    collection: "inquiries",
    id: f.inquiry.id,
    req: { user: actor },
    data: { team: team.id },
  });
  const client = await crmAction(p, actor, {
    action: "createClient",
    operationKey: randomUUID(),
    kind: "company",
    displayName: "Fictional D2 client",
    language: "en",
    teamID: team.id,
  });
  const linked = await crmAction(p, actor, {
    action: "linkInquiry",
    operationKey: randomUUID(),
    clientID: client.clientID,
    inquiryID: f.inquiry.id,
    expectedClientRevision: 1,
    expectedLinkRevision: 0,
    reason: "Fictional exact inquiry association",
  });
  const { grant } = await businessGrant(p, admin, customer.account.id, "inquiry", f.inquiry.id);
  const source = await p.create({
    collection: "customer-grant-sources",
    context: { customerAccessWriteToken },
    data: {
      grant: grant.id,
      kind: "crm-link",
      crmLink: linked.linkID,
      crmLinkRevision: linked.revision,
      createdBy: admin.id,
      grantedAt: new Date().toISOString(),
      evidence: "Fictional CRM dependent authorization",
      reason: "Fictional D2 dependent grant",
    },
  });
  const command = {
    action: "revokeInquiryLink",
    operationKey: randomUUID(),
    clientID: client.clientID,
    linkID: linked.linkID,
    expectedRevision: linked.revision,
    expectedClientRevision: linked.clientRevision,
    reason: "Fictional unlink only dependent access",
  };
  const capped = new Proxy(p, {
    get(target, key) {
      if (key !== "find") return Reflect.get(target, key);
      return (args: Parameters<typeof p.find>[0]) =>
        p.find(
          args.collection === "customer-grant-sources"
            ? { ...args, limit: 1, pagination: true, sort: "id" }
            : args,
        );
    },
  });
  const result = await crmAction(capped, actor, command);
  assert.ok(
    (await p.findByID({ collection: "customer-grant-sources", id: source.id })).revokedAt,
    "CRM unlink must revoke exact CRM-dependent source",
  );
  assert.equal(result.remainingIndependentAccess, true);
  assert.equal(
    await accessTransaction(p, "read", (req) =>
      hasBusinessCapability(
        p,
        customer.account.id,
        { kind: "inquiry", id: f.inquiry.id },
        "view",
        req,
      ),
    ),
    true,
  );
  const before = await databaseFingerprints(pool);
  assert.deepEqual(await crmAction(p, actor, command), result);
  assert.deepEqual(await databaseFingerprints(pool), before);
  const operation = (
    await p.find({
      collection: "crm-operations",
      where: { key: { equals: `${actor.id}:${command.operationKey}` } },
      limit: 1,
    })
  ).docs[0];
  for (const patch of [
    { foreignEmail: "D2 FOREIGN EMAIL CANARY" },
    { inquiryID: f.inquiry.id + 1000 },
    { revision: result.revision + 1 },
    { remainingIndependentAccess: "wrong" },
  ]) {
    await pool.query("UPDATE crm_operations SET result=$2::jsonb WHERE id=$1", [
      operation.id,
      JSON.stringify({ ...(operation.result as Record<string, unknown>), ...patch }),
    ]);
    try {
      const malformed = await databaseFingerprints(pool);
      await assert.rejects(
        () => crmAction(p, actor, command),
        { status: 503 },
        "CRM replay rejects non-whitelisted or mismatched link receipt fields",
      );
      assert.deepEqual(await databaseFingerprints(pool), malformed);
    } finally {
      await pool.query("UPDATE crm_operations SET result=$2::jsonb WHERE id=$1", [
        operation.id,
        JSON.stringify(operation.result),
      ]);
    }
  }
  await (await import("../helpers/customer-crm-cases")).customerCrmCases(p, admin, actor, identity);
  await (await import("../helpers/customer-crm-races")).customerCrmRaces(p, admin, identity);
  await (await import("../helpers/customer-crm-review")).customerCrmReview(p, admin, identity);
  console.log(
    "PASS D1d D2a CRM: selective source revocation, historical coverage, strict legacy commands, atomic replay and races",
  );
} finally {
  await p.destroy();
}
process.exit(0);

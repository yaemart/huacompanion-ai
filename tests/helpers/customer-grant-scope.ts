import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Staff, CustomerAccount, ServiceCase, Inquiry } from "../../payload-types";
import type { GrantCommand, StaffAccessActor } from "../../src/lib/customer-access";
import { relationID } from "../../src/cms/access";
import { executeGrantWithinTransaction } from "../../src/server/customer/access-command";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { authenticateAccessStaff } from "../../src/server/customer/access-auth";
import { hasBusinessCapability } from "../../src/server/customer/access-read";
import { databaseFingerprints } from "./database-fingerprints";

export async function testGrantScope(
  p: Payload,
  fixture: {
    admin: Staff;
    staffPassword: string;
    c: CustomerAccount;
    sc: ServiceCase;
    q: Inquiry;
  },
): Promise<void> {
  const { admin, staffPassword, c, sc, q } = fixture;
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const login = async (staff: Staff, password: string) => {
    const result = await p.login({ collection: "staff", data: { email: staff.email, password } });
    return authenticateAccessStaff(p, new Headers({ authorization: `JWT ${result.token}` }));
  };
  const actor = await login(admin, staffPassword);
  const run = (command: GrantCommand, identity: StaffAccessActor = actor) =>
    accessTransaction(p, "write", (req) =>
      executeGrantWithinTransaction(p, identity, command, req),
    );
  const inquiry: GrantCommand = {
    operationKey: randomUUID(),
    expectedActorID: admin.id,
    customerID: c.id,
    target: { kind: "inquiry", id: q.id },
    expected: { view: 0, confirm: 0 },
    action: "grant",
    capability: "view",
    origin: { kind: "independent" },
    reason: "fictional scoped grant",
    evidence: "fictional scoped grant",
  };
  const zero = async (command: GrantCommand, identity: StaffAccessActor, status: number) => {
    const before = await databaseFingerprints(pool);
    await assert.rejects(() => run(command, identity), { status });
    assert.deepEqual(await databaseFingerprints(pool), before);
  };
  await zero(inquiry, { id: admin.id, headers: new Headers() }, 401);
  const otherTeam = await p.create({
    collection: "teams",
    data: { name: "Fictional scoped team" },
  });
  for (const [role, team, allowed] of [
    ["operations", Number(relationID(q.team)), false],
    ["manager", otherTeam.id, false],
    ["manager", Number(relationID(q.team)), true],
  ] as const) {
    const password = randomUUID();
    const staff = await p.create({
      collection: "staff",
      context: { allowLocalStaffSetup: true },
      data: {
        name: "Fictional grant scope",
        email: `${randomUUID()}@example.invalid`,
        password,
        role,
        team,
        active: true,
      },
    });
    const identity = await login(staff, password);
    const command: GrantCommand = { ...inquiry, expectedActorID: staff.id };
    if (!allowed) await zero(command, identity, 404);
    else {
      assert.equal((await run(command, identity)).changedCount, 1);
      await p.update({
        collection: "staff",
        id: staff.id,
        req: { user: { ...admin, collection: "staff" } },
        data: { team: otherTeam.id },
      });
      await zero(command, identity, 401);
      await zero(command, await login(staff, password), 404);
    }
  }
  const slots = (
    await p.find({
      collection: "customer-business-grants",
      pagination: false,
      where: { and: [{ customer: { equals: c.id } }, { serviceCase: { equals: sc.id } }] },
      depth: 0,
    })
  ).docs;
  const view = slots.find((slot) => slot.capability === "view")!;
  const confirm = slots.find((slot) => slot.capability === "confirm-quote")!;
  const client = await p.create({
    collection: "crm-clients",
    data: {
      reference: randomUUID(),
      kind: "individual",
      displayName: "Fictional multi source",
      language: "en",
      team: Number(relationID(q.team)),
      owner: Number(relationID(q.owner)),
      status: "active",
      revision: 1,
    },
  });
  const link = await p.create({
    collection: "crm-inquiry-links",
    data: {
      client: client.id,
      inquiry: q.id,
      active: true,
      revision: 1,
      linkedBy: admin.id,
      linkedAt: new Date().toISOString(),
      reason: "fictional source relationship",
    },
  });
  const base: GrantCommand = {
    ...inquiry,
    target: { kind: "service-case", id: sc.id },
    operationKey: randomUUID(),
    expected: { view: view.revision, confirm: confirm.revision },
    origin: { kind: "crm-link", linkID: link.id, linkRevision: 1 },
  };
  const linked = await run(base);
  const confirmed = await run({
    ...base,
    operationKey: randomUUID(),
    expected: linked.revisions,
    capability: "confirm-quote",
    origin: { kind: "independent" },
  });
  const linkedSource = (
    await p.find({
      collection: "customer-grant-sources",
      pagination: false,
      depth: 0,
      where: { and: [{ grant: { equals: view.id } }, { crmLink: { equals: link.id } }] },
    })
  ).docs[0];
  const retained = await run({
    operationKey: randomUUID(),
    expectedActorID: admin.id,
    customerID: c.id,
    target: base.target,
    expected: confirmed.revisions,
    action: "revoke-source",
    capability: "view",
    sourceID: linkedSource.id,
    reason: "fictional selective revoke",
  });
  assert.equal(retained.changedCount, 1);
  assert.equal(retained.revisions.confirm, confirmed.revisions.confirm);
  assert.equal(
    await accessTransaction(p, "read", (req) =>
      hasBusinessCapability(p, c.id, base.target, "confirm-quote", req),
    ),
    true,
  );
  console.log(
    "PASS grant scope: unauthenticated, peer/foreign team, manager, lost scope replay and independent source retention",
  );
}

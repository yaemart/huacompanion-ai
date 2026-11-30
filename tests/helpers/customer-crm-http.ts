import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { databaseFingerprints } from "./database-fingerprints";
import { businessCase, businessCustomer } from "./customer-business-fixture";
import { crmAssociation, crmGrant } from "./customer-crm-cases";
export async function customerCrmHTTP(
  p: Payload,
  admin: Staff,
  base: string,
  staffHeaders: Record<string, string>,
) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const legacy = await businessCustomer(p, false),
    native = await businessCustomer(p),
    f = await businessCase(p, admin);
  const body = {
    action: "link",
    inquiryID: String(f.inquiry.id),
    email: legacy.account.email,
    reason: "Fictional legacy identity verification",
  };
  const post = (input: unknown, h = staffHeaders, origin = base) =>
    fetch(base + "/api/customer/links", {
      method: "POST",
      headers: { ...h, origin, "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  const before = await databaseFingerprints(pool);
  for (const input of [
    { ...body, action: "misspelled" },
    null,
    [],
    { ...body, force: true },
    { ...body, inquiryID: [f.inquiry.id] },
    { ...body, inquiryID: "1e0" },
    { ...body, inquiryID: 2147483648 },
  ]) {
    const denied = await post(input);
    assert.equal(denied.status, 400, "unknown actions and fields must never default to linking");
    assert.equal(denied.headers.get("cache-control"), "no-store");
    assert.deepEqual(await databaseFingerprints(pool), before);
  }
  assert.equal((await post(body, staffHeaders, "https://example.invalid")).status, 403);
  assert.ok([401, 403].includes((await post(body, {})).status));
  for (const action of ["link", "revoke"]) {
    const denied = await post({ ...body, action, email: native.account.email });
    assert.equal(denied.status, 409);
    assert.equal(denied.headers.get("cache-control"), "no-store");
  }
  assert.deepEqual(await databaseFingerprints(pool), before);
  assert.equal(
    (await post(body)).status,
    200,
    "legacy canonical numeric string ID remains supported",
  );
  assert.equal((await post({ ...body, action: "revoke" })).status, 200);
  const foreignTeam = await p.create({
    collection: "teams",
    data: { name: `Fictional foreign D2 ${randomUUID()}` },
  });
  const foreignPassword = randomUUID();
  const foreign = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional foreign operator",
      email: `${randomUUID()}@example.invalid`,
      password: foreignPassword,
      role: "operations",
      team: foreignTeam.id,
      active: true,
    },
  });
  const foreignLogin = await p.login({
    collection: "staff",
    data: { email: foreign.email, password: foreignPassword },
  });
  const foreignHeaders = { authorization: `JWT ${foreignLogin.token}` };
  const beforeForeign = await databaseFingerprints(pool);
  assert.equal((await post(body, foreignHeaders)).status, 404);
  assert.deepEqual(await databaseFingerprints(pool), beforeForeign);
  const linked = await crmAssociation(p, admin, f.inquiry.id);
  const view = await crmGrant(
    p,
    admin,
    native.account.id,
    f.c.id,
    "view",
    linked.command.linkID,
    linked.linked.revision,
  );
  const confirm = await crmGrant(
    p,
    admin,
    native.account.id,
    f.c.id,
    "confirm-quote",
    linked.command.linkID,
    linked.linked.revision,
  );
  const beforeCrmForeign = await databaseFingerprints(pool);
  const deniedCrm = await fetch(base + "/api/crm", {
    method: "POST",
    headers: { ...foreignHeaders, origin: base, "content-type": "application/json" },
    body: JSON.stringify(linked.command),
  });
  assert.equal(deniedCrm.status, 404);
  assert.deepEqual(await databaseFingerprints(pool), beforeCrmForeign);
  const shortReason = await fetch(base + "/api/crm", {
    method: "POST",
    headers: { ...staffHeaders, origin: base, "content-type": "application/json" },
    body: JSON.stringify({ ...linked.command, reason: "abcdef\u{1f600}\u{1f600}" }),
  });
  assert.equal(
    shortReason.status,
    400,
    "invalid codepoint reason must remain editable, not freeze as unknown500",
  );
  assert.deepEqual(await databaseFingerprints(pool), beforeCrmForeign);
  const cr = await fetch(base + "/api/crm", {
    method: "POST",
    headers: { ...staffHeaders, origin: base, "content-type": "application/json" },
    body: JSON.stringify(linked.command),
  });
  assert.equal(cr.status, 200);
  const receipt = await cr.json();
  assert.equal(receipt.remainingIndependentAccess, false);
  assert.equal(JSON.stringify(receipt).includes(native.account.email), false);
  for (const source of [view.source, confirm.source])
    assert.ok(
      (await p.findByID({ collection: "customer-grant-sources", id: source.id })).revokedAt,
    );
  const beforePrivate = await databaseFingerprints(pool);
  for (const slug of [
    "customer-business-grants",
    "customer-grant-sources",
    "customer-access-cutovers",
    "customer-access-receipts",
  ]) {
    for (const path of [
      slug,
      slug + "/1",
      slug + "/versions",
      slug + "/export",
      slug + "/file/private.txt",
    ]) {
      const r = await fetch(base + "/api/" + path, { headers: staffHeaders });
      assert.equal(r.status, 501, path);
      assert.equal((await r.text()).includes(native.account.email), false);
    }
  }
  const graph = await fetch(base + "/api/graphql", {
    method: "POST",
    headers: { ...staffHeaders, origin: base, "content-type": "application/json" },
    body: JSON.stringify({ query: "{ CustomerBusinessGrants { docs { id } } }" }),
  });
  assert.ok(graph.status >= 400, "generic GraphQL remains disabled");
  assert.equal((await graph.text()).includes(native.account.email), false);
  assert.deepEqual(await databaseFingerprints(pool), beforePrivate);
  for (const action of ["link", "revoke"]) {
    const password = randomUUID();
    const staff = await p.create({
      collection: "staff",
      context: { allowLocalStaffSetup: true },
      data: {
        name: "Fictional D2 race admin",
        email: `${randomUUID()}@example.invalid`,
        password,
        role: "admin",
        active: true,
      },
    });
    const login = await p.login({ collection: "staff", data: { email: staff.email, password } });
    const headers = { authorization: `JWT ${login.token}` };
    const account = await businessCustomer(p, false),
      q = await businessCase(p, admin);
    const command = {
      action,
      inquiryID: q.inquiry.id,
      email: account.account.email,
      reason: "Fictional native logout wait test",
    };
    if (action === "revoke")
      await p.create({
        collection: "customer-inquiry-links",
        data: {
          customer: account.account.id,
          inquiry: q.inquiry.id,
          active: true,
          dedupe: `${account.account.id}:${q.inquiry.id}`,
          verifiedBy: admin.id,
          verifiedAt: new Date().toISOString(),
          verificationReason: "Fictional preexisting old source",
        },
      });
    const lock = await pool.connect();
    await lock.query("BEGIN");
    await lock.query("SELECT pg_advisory_xact_lock(726281)");
    const pending = post(command, headers);
    try {
      const deadline = Date.now() + 10000;
      while (
        !(
          await pool.query(
            "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=726281 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
          )
        ).rowCount
      ) {
        assert.ok(Date.now() < deadline, "actual old API request must wait on281");
        await new Promise((r) => setTimeout(r, 10));
      }
      const logout = await fetch(base + "/api/staff/logout", {
        method: "POST",
        headers: { ...headers, origin: base },
      });
      assert.equal(logout.status, 200);
      const afterLogout = await databaseFingerprints(pool);
      await lock.query("COMMIT");
      assert.equal(
        (await pending).status,
        401,
        "logout completed before lock acquisition forbids old link/revoke writes",
      );
      assert.deepEqual(await databaseFingerprints(pool), afterLogout);
    } finally {
      await lock.query("ROLLBACK");
      lock.release();
    }
  }
  console.log(
    "PASS D2a actual Next HTTP: strict old commands, legacy compatibility, native source isolation, CRM selective revocation and real logout while link/revoke waits281",
  );
}

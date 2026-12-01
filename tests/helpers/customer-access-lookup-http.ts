import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { businessCase, businessCustomer, businessGrant } from "./customer-business-fixture";
import { cutoverFixture } from "./customer-cutover-fixture";
import { authenticateCrm } from "../../src/server/crm/access";
import { linkCustomerInquiry } from "../../src/server/customer/service";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { databaseFingerprints } from "./database-fingerprints";
export async function lookupHTTP(
  p: Payload,
  admin: Staff,
  base: string,
  h: Record<string, string>,
) {
  const f = await businessCase(p, admin),
    c = await businessCustomer(p),
    old = await businessCustomer(p, false);
  const inactive = await p.create({
      collection: "customer-accounts",
      data: {
        email: randomUUID() + "@example.invalid",
        active: false,
        verifiedAt: new Date().toISOString(),
      },
    }),
    unverified = await p.create({
      collection: "customer-accounts",
      data: { email: randomUUID() + "@example.invalid", active: true },
    });
  const body = {
    action: "resolve-account",
    target: { kind: "service-case", id: f.c.id },
    email: c.account.email,
    expectedActorID: admin.id,
  };
  const post = (input: unknown, headers = h, origin = base, suffix = "") =>
    fetch(base + "/api/customer/access" + suffix, {
      method: "POST",
      headers: { ...headers, origin, "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  const pool = (p.db as unknown as PostgresAdapter).pool,
    before = await databaseFingerprints(pool);
  const r = await post({ ...body, email: " " + body.email.toUpperCase() + " " });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const d = await r.json();
  assert.deepEqual(Object.keys(d).sort(), ["customerID", "maskedEmail", "track"]);
  assert.equal(d.customerID, c.account.id);
  assert.equal(d.track, "v1");
  assert.notEqual(d.maskedEmail, c.account.email);
  assert.equal((await (await post({ ...body, email: old.account.email })).json()).track, "legacy");
  let hidden: unknown;
  for (const email of ["missing@example.invalid", inactive.email, unverified.email]) {
    const response = await post({ ...body, email });
    assert.equal(response.status, 404);
    const data = await response.json();
    if (!hidden) hidden = data;
    assert.deepEqual(data, hidden);
  }
  const unavailable = await post({ ...body, target: { kind: "service-case", id: 2147483647 } });
  assert.equal(unavailable.status, 404);
  assert.deepEqual(await unavailable.json(), hidden);
  for (const bad of [
    { ...body, expectedActorID: undefined },
    { ...body, extra: true },
    { ...body, email: [] },
    { ...body, email: "bad" },
    { ...body, target: null },
    { ...body, target: { ...body.target, extra: true } },
    { ...body, target: { kind: "case", id: 1 } },
    { ...body, target: { kind: "inquiry", id: 2147483648 } },
    { ...body, target: { kind: "inquiry", id: "1" } },
    { ...body, email: "x".repeat(16384) },
  ])
    assert.equal((await post(bad)).status, bad.email?.length === 16384 ? 413 : 400);
  assert.equal((await post(body, {})).status, 401);
  assert.equal((await post(body, h, "https://example.invalid")).status, 403);
  assert.equal((await post({ ...body, expectedActorID: admin.id + 10000 })).status, 403);
  assert.equal((await post(body, h, base, "?unused=1")).status, 400);
  const query = new URLSearchParams({
    resource: "grants",
    customerID: String(c.account.id),
    targetKind: "service-case",
    targetID: String(f.c.id),
    expectedActorID: String(admin.id + 10000),
  });
  assert.equal((await fetch(base + "/api/customer/access?" + query, { headers: h })).status, 403);
  const legacy = await fetch(base + "/api/customer/links", {
    method: "POST",
    headers: { ...h, origin: base, "content-type": "application/json" },
    body: JSON.stringify({
      action: "link",
      inquiryID: f.inquiry.id,
      email: old.account.email,
      reason: "Fictional old employee stale SSR identity",
      expectedActorID: admin.id + 10000,
    }),
  });
  assert.equal(legacy.status, 403);
  assert.deepEqual(await databaseFingerprints(pool), before);
  for (const role of ["operations", "editor"] as const) {
    const password = randomUUID(),
      user = await p.create({
        collection: "staff",
        context: { allowLocalStaffSetup: true },
        data: {
          name: "Fictional lookup denied",
          email: randomUUID() + "@example.invalid",
          password,
          role,
          active: true,
        },
      });
    const login = await p.login({ collection: "staff", data: { email: user.email, password } });
    const headers = { authorization: "JWT " + login.token },
      before = await databaseFingerprints(pool);
    const response = await post({ ...body, expectedActorID: user.id }, headers);
    assert.equal(response.status, role === "editor" ? 403 : 404);
    if (role === "operations") assert.deepEqual(await response.json(), hidden);
    assert.deepEqual(await databaseFingerprints(pool), before);
  }
  const bindA = await businessCustomer(p, false),
    bindB = await businessCustomer(p, false),
    bindingCase = await businessCase(p, admin),
    email = bindA.account.email;
  await p.update({
    collection: "customer-accounts",
    id: bindA.account.id,
    data: { email: randomUUID() + "@example.invalid" },
  });
  await p.update({ collection: "customer-accounts", id: bindB.account.id, data: { email } });
  const bound = {
    inquiryID: bindingCase.inquiry.id,
    email,
    reason: "Fictional verified subject frozen before email moved",
    expectedActorID: admin.id,
    expectedCustomerID: bindB.account.id,
  };
  const legacyPost = (input: unknown) =>
    fetch(base + "/api/customer/links", {
      method: "POST",
      headers: { ...h, origin: base, "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  for (const action of ["link", "revoke"]) {
    const before = await databaseFingerprints(pool);
    assert.equal(
      (await legacyPost({ ...bound, action, expectedCustomerID: bindA.account.id })).status,
      409,
    );
    assert.deepEqual(await databaseFingerprints(pool), before);
    for (const expectedCustomerID of [null, "1", 0, 2147483648, {}, []])
      assert.equal((await legacyPost({ ...bound, action, expectedCustomerID })).status, 400);
    assert.deepEqual(await databaseFingerprints(pool), before);
    assert.equal(
      (await legacyPost({ ...bound, action })).status,
      200,
      "verified current customer remains compatible",
    );
  }
  console.log(
    "PASS D3a1 review actual legacy HTTP customer binding409/strict400/positive compatibility",
  );
  const context = { customerAccessWriteToken };
  for (const capability of ["view", "confirm-quote"] as const) {
    const slot = await p.create({
      collection: "customer-business-grants",
      context,
      data: {
        customer: c.account.id,
        targetKind: "service-case",
        serviceCase: f.c.id,
        capability,
        revision: capability === "view" ? 25 : 1,
      },
    });
    for (let i = 0; i < (capability === "view" ? 25 : 1); i++)
      await p.create({
        collection: "customer-grant-sources",
        context,
        data: {
          grant: slot.id,
          kind: "independent",
          evidence: "Fictional representative verification",
          reason: "Fictional source history",
          createdBy: admin.id,
          grantedAt: new Date().toISOString(),
          ...(capability === "view" && i < 24
            ? {
                revokedAt: new Date().toISOString(),
                revokedBy: admin.id,
                revocationReason: "Fictional history",
              }
            : {}),
        },
      });
  }
  const password = randomUUID(),
    other = await p.create({
      collection: "staff",
      context: { allowLocalStaffSetup: true },
      data: {
        name: "Fictional switched admin",
        email: randomUUID() + "@example.invalid",
        password,
        role: "admin",
        active: true,
      },
    });
  const login = await p.login({ collection: "staff", data: { email: other.email, password } });
  const inactiveBrowser = await businessCustomer(p, false);
  await linkCustomerInquiry(p, await authenticateCrm(p, new Headers(h)), {
    inquiryID: f.inquiry.id,
    email: inactiveBrowser.account.email,
    reason: "Fictional prior legacy grant before suspension",
  });
  await p.update({
    collection: "customer-accounts",
    id: inactiveBrowser.account.id,
    data: { active: false },
  });
  const replacement = await p.create({
    collection: "inquiries",
    req: { user: { ...admin, collection: "staff" } },
    data: {
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      name: "Fictional new parent",
      email: "fictional@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "new",
    },
  });
  const cutover = await cutoverFixture(p, admin, { id: admin.id, headers: new Headers(h) });
  const previewMutationCustomer = await businessCustomer(p, false);
  const previewTeam = await p.create({
    collection: "teams",
    data: { name: "Fictional preview operator team" },
  });
  const previewPassword = randomUUID(),
    previewOperator = await p.create({
      collection: "staff",
      context: { allowLocalStaffSetup: true },
      data: {
        name: "Fictional preview operator",
        email: randomUUID() + "@example.invalid",
        password: previewPassword,
        role: "operations",
        active: true,
        team: previewTeam.id,
      },
    });
  await p.update({
    collection: "inquiries",
    id: f.inquiry.id,
    req: { user: { ...admin, collection: "staff" } },
    data: { team: previewTeam.id, owner: previewOperator.id },
  });
  const previewLogin = await p.login({
    collection: "staff",
    data: { email: previewOperator.email, password: previewPassword },
  });
  const previewHeaders = { authorization: "JWT " + previewLogin.token };
  const previewBefore = await databaseFingerprints(pool);
  const deniedPreview = await fetch(
    base +
      "/api/customer/access?" +
      new URLSearchParams({
        resource: "cutover-preview",
        customerID: String(cutover.customer.id),
        expectedActorID: String(previewOperator.id),
      }),
    { headers: previewHeaders },
  );
  assert.equal(deniedPreview.status, 403);
  assert.equal(deniedPreview.headers.get("cache-control"), "no-store");
  assert.equal("links" in (await deniedPreview.json()), false);
  assert.deepEqual(await databaseFingerprints(pool), previewBefore);
  const grantSuccess = await businessCustomer(p);
  await businessGrant(p, admin, grantSuccess.account.id, "service-case", f.c.id);
  const revocation = await businessCustomer(p);
  const revokeView = await businessGrant(p, admin, revocation.account.id, "service-case", f.c.id);
  await p.update({
    collection: "customer-business-grants",
    id: revokeView.grant.id,
    context,
    data: { revision: 2 },
  });
  for (let n = 0; n < 25; n++)
    await p.create({
      collection: "customer-grant-sources",
      context,
      data: {
        grant: revokeView.grant.id,
        kind: "independent",
        evidence: "Fictional scoped source evidence",
        reason: "Fictional source review",
        createdBy: admin.id,
        grantedAt: new Date().toISOString(),
        ...(n < 24
          ? {
              revokedAt: new Date().toISOString(),
              revokedBy: admin.id,
              revocationReason: "Fictional history",
            }
          : {}),
      },
    });
  await businessGrant(p, admin, revocation.account.id, "service-case", f.c.id, "confirm-quote");
  const crm = await (
    await import("./customer-crm-grant-basis")
  ).crmGrantLink(p, admin, f.inquiry.id, previewTeam.id);
  const settings = await p.findGlobal({ slug: "customer-settings" });
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  try {
    const before = await databaseFingerprints(pool);
    await (
      await import("./customer-access-ui-browser")
    ).accessBrowser(base, h, f.c.id, c.account.email, { authorization: "JWT " + login.token });
    assert.deepEqual(await databaseFingerprints(pool), before);
    let recoveryBefore: Awaited<ReturnType<typeof databaseFingerprints>>;
    let movedBefore: Awaited<ReturnType<typeof databaseFingerprints>> | undefined;
    await (
      await import("./customer-access-ui-browser")
    ).accessBrowser(
      base,
      h,
      f.c.id,
      c.account.email,
      { authorization: "JWT " + login.token },
      {
        legacyEmail: old.account.email,
        inactiveEmail: inactiveBrowser.account.email,
        inquiryID: f.inquiry.id,
        cutover: {
          email: cutover.customer.email,
          mutationEmail: previewMutationCustomer.account.email,
          customerID: cutover.customer.id,
          operatorHeaders: previewHeaders,
          operatorID: previewOperator.id,
          legacyLinkID: cutover.links[0].id,
        },
        move: async () => {
          await pool.query("UPDATE service_cases SET inquiry_id=$2 WHERE id=$1", [
            f.c.id,
            replacement.id,
          ]);
          movedBefore = await databaseFingerprints(pool);
          return replacement.id;
        },
      },
      {
        inquiryScope: {
          headers: previewHeaders,
          staffID: previewOperator.id,
          reparent: async () => {
            await pool.query("UPDATE service_cases SET inquiry_id=$2 WHERE id=$1", [
              f.c.id,
              replacement.id,
            ]);
            return async () => {
              await pool.query("UPDATE service_cases SET inquiry_id=$2 WHERE id=$1", [
                f.c.id,
                f.inquiry.id,
              ]);
            };
          },
          transfer: async () => {
            await pool.query("UPDATE inquiries SET owner_id=NULL WHERE id=$1", [f.inquiry.id]);
            return async () => {
              await pool.query("UPDATE inquiries SET owner_id=$2 WHERE id=$1", [
                f.inquiry.id,
                previewOperator.id,
              ]);
            };
          },
        },
        crm: { linkID: crm.link.id, linkRevision: crm.link.revision },
        revocation: {
          email: revocation.account.email,
          customerID: revocation.account.id,
          sourceID: revokeView.source.id,
        },
        grantSuccess: { email: grantSuccess.account.email, customerID: grantSuccess.account.id },
        staffID: admin.id,
        customerID: c.account.id,
        otherCaseID: bindingCase.c.id,
        checkpoint: async () => {
          recoveryBefore = await databaseFingerprints(pool);
        },
        unchanged: async () => assert.deepEqual(await databaseFingerprints(pool), recoveryBefore),
      },
    );
    assert.ok(movedBefore);
    assert.deepEqual(await databaseFingerprints(pool), movedBefore);
    await p.update({
      collection: "customer-accounts",
      id: inactiveBrowser.account.id,
      data: { active: true },
    });
    const revoked = await p.find({
      collection: "customer-inquiry-links",
      depth: 0,
      where: {
        and: [
          { customer: { equals: inactiveBrowser.account.id } },
          { inquiry: { equals: f.inquiry.id } },
        ],
      },
    });
    assert.equal(revoked.docs.length, 1);
    assert.equal(revoked.docs[0].active, false);
    await p.create({
      collection: "service-cases",
      data: {
        inquiry: f.inquiry.id,
        title: "Fictional later case after revocation",
        stage: "discovery",
        revision: 1,
      },
    });
    const reopened = await fetch(base + "/api/business/customer", {
      headers: { cookie: "hua-customer=" + inactiveBrowser.token },
    });
    assert.equal(reopened.status, 200);
    assert.deepEqual(
      await reopened.json(),
      { cases: [] },
      "re-enable and a later case must not revive revoked legacy access",
    );
    console.log(
      "PASS D3a1 review disabled legacy revocation remains denied after reactivation and a future case",
    );
  } finally {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: settings.enabled } });
  }
  console.log(
    "PASS D3a1 actual HTTP scoped normalized lookup/opaque404/roles/identity/Origin/16KiB/no-store and zero writes",
  );
}

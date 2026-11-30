import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { businessCase, businessCustomer } from "./customer-business-fixture";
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
  const settings = await p.findGlobal({ slug: "customer-settings" });
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  try {
    const before = await databaseFingerprints(pool);
    await (
      await import("./customer-access-ui-browser")
    ).accessBrowser(base, h, f.c.id, c.account.email, { authorization: "JWT " + login.token });
    assert.deepEqual(await databaseFingerprints(pool), before);
  } finally {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: settings.enabled } });
  }
  console.log(
    "PASS D3a1 actual HTTP scoped normalized lookup/opaque404/roles/identity/Origin/16KiB/no-store and zero writes",
  );
}

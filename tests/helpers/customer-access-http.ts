import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { databaseFingerprints } from "./database-fingerprints";
import { importedFixture } from "./customer-imported-cases";
import { cutoverFixture } from "./customer-cutover-fixture";
export async function customerAccessHTTP(
  p: Payload,
  admin: Staff,
  base: string,
  h: Record<string, string>,
) {
  const reviewErrors: unknown[] = [];
  const review = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      console.log("PASS D2b2 review " + name);
    } catch (e) {
      reviewErrors.push(e);
      console.error("D2b2 review failed " + name + ": " + String(e));
    }
  };
  const path = "/api/customer/access",
    pool = (p.db as unknown as PostgresAdapter).pool;
  const get = (q: string, headers = h) => fetch(base + path + "?" + q, { headers });
  const post = (body: unknown, headers = h, origin = base) =>
    fetch(base + path, {
      method: "POST",
      headers: { ...headers, origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const identity = { id: admin.id, headers: new Headers(h) };
  const f = await importedFixture(p, admin, identity);
  const q =
    "resource=grants&customerID=" + f.customer.id + "&targetKind=inquiry&targetID=" + f.inquiry.id;
  const before = await databaseFingerprints(pool);
  assert.equal((await get(q, {})).status, 401, "missing new route must not return404");
  const list = await get(q);
  assert.equal(list.status, 200);
  assert.equal(list.headers.get("cache-control"), "no-store");
  const data = await list.json();
  assert.equal(data.totalDocs, 1);
  assert.equal(data.docs.length, 1);
  assert.deepEqual(
    Object.keys(data.docs[0]).sort(),
    [
      "grantID",
      "capability",
      "revision",
      "sourceID",
      "kind",
      "evidence",
      "reason",
      "grantedAt",
      "revokedAt",
    ].sort(),
  );
  const source =
    "resource=imported-link-preview&customerID=" +
    f.customer.id +
    "&targetKind=inquiry&targetID=" +
    f.inquiry.id +
    "&sourceID=" +
    data.docs[0].sourceID;
  const preview = await get(source);
  assert.equal(preview.status, 200);
  const impact = await preview.json();
  assert.deepEqual(
    Object.keys(impact).sort(),
    ["customerID", "legacyLinkID", "targets", "changedCount", "expectedDigest"].sort(),
  );
  for (const target of impact.targets)
    assert.deepEqual(
      Object.keys(target).sort(),
      [
        "kind",
        "id",
        "changedCount",
        "viewRemains",
        "confirmRemains",
        "confirmCascades",
        "revisions",
      ].sort(),
    );
  assert.equal(impact.legacyLinkID, f.links[0].id);
  assert.equal(impact.changedCount, 2);
  assert.equal(impact.targets.length, 2);
  assert.ok(impact.targets.every((t: { viewRemains: boolean }) => t.viewRemains === false));
  const legacy = await get(
    "resource=imported-link-preview&customerID=" + f.customer.id + "&legacyLinkID=" + f.links[0].id,
  );
  assert.equal(legacy.status, 200);
  assert.deepEqual(await legacy.json(), impact);
  for (const bad of [
    q + "&customerID=" + f.customer.id,
    q + "&force=true",
    q.replace("targetID=" + f.inquiry.id, "targetID=1e0"),
    q + "&limit=101",
    source + "&legacyLinkID=" + f.links[0].id,
    "resource=wat&customerID=1",
  ])
    assert.equal((await get(bad)).status, 400, bad);
  assert.equal(
    (await get(source.replace("sourceID=" + data.docs[0].sourceID, "sourceID=2147483647"))).status,
    404,
  );
  const command = { ...f.revoke, expectedDigest: impact.expectedDigest };
  for (const body of [
    null,
    [],
    { ...command, force: true },
    { ...command, action: "typo" },
    { ...command, legacyLinkID: "1" },
  ])
    assert.equal((await post(body)).status, 400);
  assert.equal((await post(command, {})).status, 401);
  assert.equal((await post(command, h, "https://example.invalid")).status, 403);
  assert.equal((await post({ ...command, expectedActorID: admin.id + 10000 })).status, 403);
  assert.equal((await post(command)).status, 503, "release gate remains closed");
  for (const query of ["?unexpected=1", "?repeat=1&repeat=2"])
    await review("POST query " + query, async () => {
      const before = await databaseFingerprints(pool);
      const response = await fetch(base + path + query, {
        method: "POST",
        headers: { ...h, origin: base, "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      assert.equal(response.status, 400);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.deepEqual(await databaseFingerprints(pool), before);
    });

  const grant = {
    action: "grant",
    operationKey: randomUUID(),
    expectedActorID: admin.id,
    customerID: f.customer.id,
    target: { kind: "inquiry", id: f.inquiry.id },
    capability: "view",
    expected: { view: 1, confirm: 0 },
    origin: { kind: "independent" },
    reason: "Fictional explicit authorization",
    evidence: "Fictional independent verification",
  };
  assert.equal((await post(grant)).status, 503);
  assert.equal((await post({ ...grant, expected: { view: 2147483648, confirm: 0 } })).status, 503);
  const deepBody = JSON.stringify({ ...command, legacyLinkID: "DEEP_ID_PLACEHOLDER" }).replace(
    '"DEEP_ID_PLACEHOLDER"',
    "[".repeat(7000) + "0" + "]".repeat(7000),
  );
  assert.ok(Buffer.byteLength(deepBody) < 16384);
  const deep = await fetch(base + path, {
    method: "POST",
    headers: { ...h, origin: base, "content-type": "application/json" },
    body: deepBody,
  });
  assert.equal(deep.status, 400);
  const huge = await fetch(base + path, {
    method: "POST",
    headers: { ...h, origin: base, "content-type": "application/json" },
    body: JSON.stringify({ padding: "x".repeat(16384) }),
  });
  assert.equal(huge.status, 413);
  assert.deepEqual(await databaseFingerprints(pool), before);
  const old = await cutoverFixture(p, admin, identity);
  const beforeCut = await databaseFingerprints(pool);
  assert.equal(
    (await get(source.replace("targetID=" + f.inquiry.id, "targetID=" + old.inquiry.id))).status,
    404,
  );
  assert.equal(
    (await get(source.replace("customerID=" + f.customer.id, "customerID=" + old.customer.id)))
      .status,
    404,
  );
  const cut = await get("resource=cutover-preview&customerID=" + old.customer.id);
  assert.equal(cut.status, 200);
  assert.equal((await post(old.command)).status, 503);
  assert.deepEqual(await databaseFingerprints(pool), beforeCut);
  for (const role of ["operations", "editor"] as const) {
    const password = randomUUID(),
      user = await p.create({
        collection: "staff",
        context: { allowLocalStaffSetup: true },
        data: {
          name: "Fictional D2b2 denied staff",
          email: randomUUID() + "@example.invalid",
          password,
          role,
          active: true,
        },
      });
    const login = await p.login({ collection: "staff", data: { email: user.email, password } }),
      headers = { authorization: "JWT " + login.token };
    const before = await databaseFingerprints(pool);
    assert.equal((await get(q, headers)).status, role === "editor" ? 403 : 404);
    assert.equal((await get(source, headers)).status, role === "editor" ? 403 : 404);
    if (role === "operations")
      await review("opaque legacy404", async () => {
        const prefix = "resource=imported-link-preview&customerID=";
        const hidden = await get(
          prefix + f.customer.id + "&legacyLinkID=" + f.links[0].id,
          headers,
        );
        const missing = await get(prefix + f.customer.id + "&legacyLinkID=2147483647", headers);
        const wrong = await get(
          prefix + old.customer.id + "&legacyLinkID=" + f.links[0].id,
          headers,
        );
        for (const response of [hidden, missing, wrong]) {
          assert.equal(response.status, 404);
          assert.equal(response.headers.get("cache-control"), "no-store");
        }
        const body = await missing.json();
        assert.deepEqual(await hidden.json(), body);
        assert.deepEqual(await wrong.json(), body);
      });
    assert.deepEqual(await databaseFingerprints(pool), before);
  }
  for (const query of [
    q,
    source,
    "resource=cutover-preview&customerID=" + old.customer.id,
    "lookup",
  ]) {
    const password = randomUUID(),
      user = await p.create({
        collection: "staff",
        context: { allowLocalStaffSetup: true },
        data: {
          name: "Fictional D2b2 departing",
          email: randomUUID() + "@example.invalid",
          password,
          role: "admin",
          active: true,
        },
      });
    const login = await p.login({ collection: "staff", data: { email: user.email, password } }),
      headers = { authorization: "JWT " + login.token };
    const hold = await pool.connect();
    try {
      await hold.query("SELECT pg_advisory_lock(726281)");
      const pending =
        query === "lookup"
          ? post(
              {
                action: "resolve-account",
                target: { kind: "inquiry", id: f.inquiry.id },
                email: f.customer.email,
                expectedActorID: user.id,
              },
              headers,
            )
          : get(query, headers);
      const deadline = Date.now() + 10000;
      while (
        !(
          await pool.query(
            "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=726281 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
          )
        ).rowCount
      ) {
        assert.ok(Date.now() < deadline);
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.equal(
        (
          await fetch(base + "/api/staff/logout", {
            method: "POST",
            headers: { ...headers, origin: base },
          })
        ).status,
        200,
      );
      const before = await databaseFingerprints(pool);
      await hold.query("SELECT pg_advisory_unlock_all()");
      const response = await pending;
      assert.equal(response.status, 401);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.deepEqual(await databaseFingerprints(pool), before);
    } finally {
      await hold.query("SELECT pg_advisory_unlock_all()");
      hold.release();
    }
  }
  await (await import("./customer-access-lookup-http")).lookupHTTP(p, admin, base, h);
  if (reviewErrors.length) throw new AggregateError(reviewErrors, "D2b2 review regressions");
  console.log(
    "PASS D2b2 actual HTTP strict reads/commands, source preview bridge, closed writes, 16KiB, native logout waits and zero writes",
  );
}

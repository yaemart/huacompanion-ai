import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { databaseFingerprints } from "./database-fingerprints";
export async function inquiryEntryHTTP(
  p: Payload,
  admin: Staff,
  base: string,
  headers: {
    admin: Record<string, string>;
    op: Record<string, string>;
    editor: Record<string, string>;
    manager: Record<string, string>;
  },
  operator: Staff,
  manager: Staff,
) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const inquiry = await p.create({
    collection: "inquiries",
    req: { user: { ...admin, collection: "staff" } },
    data: {
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      name: "PRIVATE entry subject",
      email: "entry@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "new",
      team: operator.team,
      owner: operator.id,
    },
  });
  const url = (suffix = "", id = inquiry.id, actor = admin.id) =>
    base +
    "/api/customer/access?resource=inquiry-context&inquiryID=" +
    id +
    "&expectedActorID=" +
    actor +
    suffix;
  const original = await p.findGlobal({ slug: "customer-settings" });
  try {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: false } });
    const before = await databaseFingerprints(pool);
    const r = await fetch(url(), { headers: headers.admin });
    assert.equal(r.status, 200, "D3a2h missing independent inquiry context");
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.deepEqual(await r.json(), {
      target: { kind: "inquiry", id: inquiry.id },
      reference: inquiry.reference,
      features: { customerCenter: false },
    });
    const page = await fetch(base + "/business-center?inquiryID=" + inquiry.id, {
      headers: headers.admin,
    });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /咨询独立授权/);
    for (const q of [
      "inquiryID=0",
      "inquiryID=01",
      "inquiryID=2147483648",
      "inquiryID=1&inquiryID=2",
      "inquiryID=1&id=1",
      "inquiryID=1&access=inquiry",
      "inquiryID=1&recoverInquiry=1",
    ]) {
      assert.equal(
        (await fetch(base + "/business-center?" + q, { headers: headers.admin })).status,
        404,
      );
    }
    assert.equal(
      (await fetch(url("", inquiry.id, manager.id), { headers: headers.manager })).status,
      200,
    );
    assert.equal((await fetch(url(), { headers: {} })).status, 401);
    assert.equal((await fetch(url(), { headers: headers.editor })).status, 403);
    assert.equal(
      (await fetch(url("", inquiry.id, admin.id + 100000), { headers: headers.admin })).status,
      403,
    );
    for (const suffix of ["&unused=1", "&customerID=1", "&inquiryID=1", "&expectedActorID=1"]) {
      assert.equal((await fetch(url(suffix), { headers: headers.admin })).status, 400);
    }
    for (const raw of ["0", "01", "2147483648", "-1", "1.2", "x"]) {
      const u = new URL(url());
      u.searchParams.set("inquiryID", raw);
      assert.equal((await fetch(u, { headers: headers.admin })).status, 400);
    }
    assert.equal(
      (await fetch(url("", inquiry.id, operator.id), { headers: headers.op })).status,
      200,
    );
    assert.deepEqual(await databaseFingerprints(pool), before);
    await pool.query("UPDATE inquiries SET owner_id=NULL WHERE id=$1", [inquiry.id]);
    const moved = await databaseFingerprints(pool);
    const denied = await fetch(url("", inquiry.id, operator.id), { headers: headers.op });
    const missing = await fetch(url("", 2147483647, operator.id), { headers: headers.op });
    assert.equal(denied.status, 404);
    assert.equal(missing.status, 404);
    assert.deepEqual(await denied.json(), await missing.json());
    assert.deepEqual(await databaseFingerprints(pool), moved);
    await pool.query("UPDATE inquiries SET owner_id=$2 WHERE id=$1", [inquiry.id, operator.id]);
    const otherTeam = await p.create({
      collection: "teams",
      data: { name: "Fictional isolated context team" },
    });
    const originalTeam = (
      await pool.query("SELECT team_id FROM inquiries WHERE id=$1", [inquiry.id])
    ).rows[0].team_id;
    await pool.query("UPDATE inquiries SET team_id=$2 WHERE id=$1", [inquiry.id, otherTeam.id]);
    const foreign = await databaseFingerprints(pool);
    assert.equal(
      (await fetch(url("", inquiry.id, operator.id), { headers: headers.op })).status,
      404,
    );
    assert.equal(
      (await fetch(url("", inquiry.id, manager.id), { headers: headers.manager })).status,
      404,
    );
    assert.deepEqual(await databaseFingerprints(pool), foreign);
    await pool.query("UPDATE inquiries SET team_id=$2 WHERE id=$1", [inquiry.id, originalTeam]);
    await pool.query("ALTER TABLE customer_settings RENAME TO d3a2h_hidden_settings");
    try {
      const failedRead = await fetch(url(), { headers: headers.admin });
      assert.equal(failedRead.status, 503);
      assert.equal(failedRead.headers.get("cache-control"), "no-store");
    } finally {
      await pool.query("ALTER TABLE d3a2h_hidden_settings RENAME TO customer_settings");
    }

    await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
    const enabled = await databaseFingerprints(pool);
    assert.equal(
      (await (await fetch(url(), { headers: headers.admin })).json()).features.customerCenter,
      true,
    );
    assert.equal(
      (
        await p.find({
          collection: "service-cases",
          where: { inquiry: { equals: inquiry.id } },
          limit: 1,
        })
      ).totalDocs,
      0,
    );
    assert.deepEqual(await databaseFingerprints(pool), enabled);
    await (
      await import("./customer-inquiry-entry-races")
    ).inquiryEntryRaces(p, admin, base, headers.admin, inquiry.id);
    await (
      await import("./customer-inquiry-entry-browser")
    ).inquiryEntryBrowser(p, admin, operator, base, headers, inquiry);
    console.log(
      "PASS D3a2h real HTTP independent inquiry scope, strict parameters, closed feature, private fields and zero writes",
    );
  } finally {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: original.enabled } });
  }
}

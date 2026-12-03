import assert from "node:assert/strict";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { customerBusinessRead, confirmQuote } from "../../src/server/business/service";
import { mediaScope } from "../../src/cms/content/media-access";
import { customerAccessReleased } from "../../src/server/customer/access-release";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const f = JSON.parse(readFileSync(process.argv[2], "utf8"));
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  assert.equal(
    (await (p.db as unknown as PostgresAdapter).pool.query("SELECT current_database() AS name"))
      .rows[0].name,
    f.targetName,
  );
  assert.equal(await customerAccessReleased(p), false);
  const legacy = await customerBusinessRead(p, f.legacy);
  assert.ok("cases" in legacy);
  assert.equal(legacy.cases[0].id, f.legacyCase);
  assert.equal(legacy.cases[0].quotes[0].id, f.legacyQuote);
  assert.equal(legacy.cases[0].quotes[0].status, "accepted");
  const native = await customerBusinessRead(p, f.native);
  assert.ok("docs" in native);
  assert.equal(native.docs[0].id, f.nativeCase);
  assert.deepEqual(native.docs[0].capabilities, { view: true, confirmQuote: false });
  const outsider = await customerBusinessRead(p, f.outsider);
  assert.ok("docs" in outsider);
  assert.equal(outsider.totalDocs, 0);
  await assert.rejects(
    () =>
      confirmQuote(p, f.native, {
        action: "confirm",
        quote: f.nativeQuote,
        key: randomUUID(),
        expectedCustomerID: f.native.id,
        expectedQuoteUpdatedAt: f.nativeVersion,
      }),
    { status: 404 },
  );
  assert.equal(await mediaScope(p, null), false);
  const admin = await p.findByID({ collection: "staff", id: f.adminID });
  assert.equal(await mediaScope(p, admin), true);
  const media = await p.findByID({ collection: "content-media", id: f.mediaID });
  assert.equal(media.filename, f.filename);
  assert.equal(
    createHash("sha256")
      .update(readFileSync(join(f.root, "restored-media", f.filename)))
      .digest("hex"),
    f.mediaHash,
  );
  console.log(
    "PASS D4a fresh Payload process restored old quote ID/history, separate view-only access, outsider denial and private image hash; product remains closed",
  );
} finally {
  await p.destroy();
}
process.exit(0);

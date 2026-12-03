import assert from "node:assert/strict";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import { assertRestoreRunner } from "../../scripts/lib/customer-access-restore.mjs";
import { privateRead } from "../../scripts/lib/trial-backup-bundle.mjs";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
const { sourceURL, runID } = await assertRestoreRunner({ target: true });
const root = resolve(".local/crm-access-restore-" + runID),
  file = join(root, "upgrade.json");
assert.equal(process.argv[3], file);
const f = JSON.parse((await privateRead(file)).toString());
assert.equal(new URL(sourceURL).pathname, "/" + f.targetName);
const mode = process.argv[2];
assert.ok(["fail-a1", "fail-notifications", "migrate", "read"].includes(mode));
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const { migrations } = await import("../../src/migrations");
  const db = (p.db as unknown as PostgresAdapter).pool;
  assert.equal((await db.query("SELECT current_database() AS name")).rows[0].name, f.targetName);
  if (mode === "migrate") {
    await p.db.migrate();
  } else if (mode !== "read") {
    const selected = migrations.map((m) => ({
      name: m.name,
      down: (args: unknown) => m.down(args as Parameters<typeof m.down>[0]),
      up: async (raw: unknown) => {
        const args = raw as Parameters<typeof m.up>[0];
        await m.up(args);
        if (
          (mode === "fail-a1" && m.name === "20261129_100000_customer_business_access") ||
          (mode === "fail-notifications" &&
            m.name === "20261129_110000_customer_notification_targets")
        )
          await args.db.execute("SELECT 1/0");
      },
    }));
    await p.db.migrate({ migrations: selected });
  } else {
    const { customerBusinessRead, confirmQuote } =
      await import("../../src/server/business/service");
    const { mediaScope } = await import("../../src/cms/content/media-access");
    const { customerAccessReleased } = await import("../../src/server/customer/access-release");
    assert.equal(await customerAccessReleased(p), false);
    const legacy = await customerBusinessRead(p, f.legacy);
    assert.ok("cases" in legacy);
    assert.equal(legacy.cases[0].id, f.c);
    assert.equal(legacy.cases[0].quotes[0].id, f.quote);
    assert.equal(legacy.cases[0].quotes[0].status, "accepted");
    assert.deepEqual(
      await confirmQuote(p, f.legacy, { action: "confirm", quote: f.quote, key: f.key }),
      { case: f.c, quote: f.quote, duplicate: true },
    );
    const outsider = await customerBusinessRead(p, f.outsider);
    assert.ok("cases" in outsider);
    assert.deepEqual(outsider.cases, []);
    await assert.rejects(
      () => confirmQuote(p, f.outsider, { action: "confirm", quote: f.quote, key: f.key }),
      { status: 404 },
    );
    assert.equal(await mediaScope(p, null), false);
    assert.equal(
      await mediaScope(p, await p.findByID({ collection: "staff", id: f.adminID })),
      true,
    );
    assert.equal(
      (await p.findByID({ collection: "content-media", id: f.mediaID })).filename,
      f.filename,
    );
    assert.equal(
      createHash("sha256")
        .update(await privateRead(join(root, "restored-media", f.filename)))
        .digest("hex"),
      f.mediaHash,
    );
    assert.equal(
      (await p.findByID({ collection: "service-events", id: f.event })).action,
      "confirm",
    );
    assert.equal(
      (await p.findByID({ collection: "customer-inquiry-links", id: f.link })).active,
      true,
    );
  }
  console.log("PASS D4b target child " + mode);
} finally {
  await p.destroy();
}
process.exit(0);

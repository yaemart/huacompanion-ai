import assert from "node:assert/strict";
import pg from "pg";
import { quoteCommandPreflight } from "../helpers/quote-command-preflight.mjs";

await quoteCommandPreflight();
const token = process.env.HUA_DELIVERY_STORAGE_RUN_ID;
assert.match(token ?? "", /^[a-f0-9]{32}$/);
assert.equal(token, process.env.HUA_CRM_RESTORE_RUN_ID);
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  assert.equal((await db.query("SELECT delivery_storage_owner($1) ok", [token])).rows[0].ok, true);
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { acceptancePreview } = await import("../helpers/delivery-acceptance-preview");
    const { resourceFixture } = await import("../helpers/delivery-resource-fixture");
    const x = await resourceFixture(p, db, "acceptance", false, (f) => acceptancePreview(p, db, f));
    assert.equal(x.lines.length, 3);
    assert.equal(x.lines[0].fulfillment, "supplier");
    assert.equal(x.lines[0].quantity, 10);
    const { exerciseMixedDelivery } = await import("../helpers/delivery-acceptance-lifecycle");
    const snapshot = await exerciseMixedDelivery(p, db, x);
    const { verifyDeliveryRestore } = await import("../helpers/delivery-acceptance-restore");
    await verifyDeliveryRestore(db, snapshot);
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

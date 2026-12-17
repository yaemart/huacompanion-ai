import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import pg from "pg";
import { assertRestoreRunner } from "../../scripts/lib/customer-access-restore.mjs";
import type { AcceptanceSnapshot } from "./delivery-acceptance-restore";

const { sourceURL, runID } = await assertRestoreRunner({ target: true });
assert.equal(process.env.HUA_DELIVERY_STORAGE_RUN_ID, runID);
assert.equal(process.env.HUA_QUOTE_SNAPSHOT_RUN_ID, runID);
const db = new pg.Client({ connectionString: sourceURL });
await db.connect();
try {
  assert.equal((await db.query("SELECT delivery_storage_owner($1) ok", [runID])).rows[0].ok, true);
} finally {
  await db.end();
}
// Bind this child only after the separate target and its physical owner have been verified.
const { quoteSnapshotEnvironmentMatches } =
  await import("../../src/server/business/quote-v3-release");
assert.equal(quoteSnapshotEnvironmentMatches(), false);
process.env.HUA_CRM_RESTORE_SOURCE_DB = new URL(sourceURL).pathname.slice(1);
const { quoteCommandPreflight } = await import("./quote-command-preflight.mjs");
await quoteCommandPreflight();
const data: AcceptanceSnapshot = JSON.parse(readFileSync(0, "utf8"));
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const { authenticateQuoteV3Customer } = await import("../../src/server/customer/quote-v3-auth");
  const { confirmQuoteV3 } = await import("../../src/server/customer/quote-v3-confirm");
  const { customerDeliveryWorkspace, confirmAmendment } =
    await import("../../src/server/delivery/amendment-confirm");
  const { decideDelivery } = await import("../../src/server/delivery/decisions");
  const principal = await authenticateQuoteV3Customer(
    p,
    new Headers({ cookie: "hua-customer=" + data.token }),
  );
  assert.deepEqual(await customerDeliveryWorkspace(p, principal, data.caseID), data.view);
  assert.equal((await confirmQuoteV3(p, principal, data.confirmation)).duplicate, true);
  assert.deepEqual(await confirmAmendment(p, principal, data.change), data.receipt);
  for (const { cmd, result } of data.decisions) {
    assert.deepEqual(await decideDelivery(p, principal, cmd), result);
  }
} finally {
  await p.destroy();
}
process.exit(0);

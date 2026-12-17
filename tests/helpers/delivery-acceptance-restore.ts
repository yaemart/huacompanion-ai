import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import pg from "pg";
import {
  assertRestoreRunner,
  captureCrmAccessRestore,
  restoreCrmAccess,
} from "../../scripts/lib/customer-access-restore.mjs";
import { databaseFingerprints } from "./database-fingerprints";
import { downgradeDelivery } from "./delivery-storage-fixture";
import type { exerciseMixedDelivery } from "./delivery-acceptance-lifecycle";

export type AcceptanceSnapshot = Awaited<ReturnType<typeof exerciseMixedDelivery>>;

export async function verifyDeliveryRestore(db: pg.Client, snapshot: AcceptanceSnapshot) {
  const { sourceURL, runID } = await assertRestoreRunner();
  const before = await databaseFingerprints(db);
  await db.query("BEGIN");
  try {
    await assert.rejects(downgradeDelivery(db), /Preserve amendment decisions/);
  } finally {
    await db.query("ROLLBACK");
  }
  assert.deepEqual(await databaseFingerprints(db), before);
  const name = "hua_crm_test_" + randomUUID().replaceAll("-", "");
  const targetURL = new URL("/" + name, sourceURL).toString();
  const owner = new pg.Client({ connectionString: new URL("/postgres", sourceURL).toString() });
  const root = resolve(".local/crm-access-restore-" + runID);
  const input = { sourceURL, targetURL, root, runID };
  await owner.connect();
  try {
    await owner.query(`CREATE DATABASE "${name}"`);
    try {
      await owner.query(`COMMENT ON DATABASE "${name}" IS 'hua-crm-restore:${runID}'`);
      await mkdir(root, { mode: 0o700 });
      await mkdir(join(root, "source-media"), { mode: 0o700 });
      const proof = await captureCrmAccessRestore(input);
      const probe = new pg.Client({ connectionString: targetURL });
      await probe.connect();
      try {
        await probe.query("CREATE TABLE delivery_restore_probe AS SELECT 1 AS sentinel");
        const occupied = await databaseFingerprints(probe);
        await assert.rejects(restoreCrmAccess(input, proof), /Restore target not empty/);
        assert.deepEqual(await databaseFingerprints(probe), occupied);
        await probe.query("DROP TABLE delivery_restore_probe");
      } finally {
        await probe.end();
      }
      await restoreCrmAccess(input, proof);
      await assert.rejects(restoreCrmAccess(input, proof), /Restore proof rejected/);
      await owner.query(`ALTER DATABASE "${name}" SET hua.delivery_owner TO '${runID}'`);
      const target = new pg.Client({ connectionString: targetURL });
      await target.connect();
      try {
        assert.deepEqual(await databaseFingerprints(target), before);
        execFileSync(
          process.execPath,
          [
            "--import",
            "./tests/helpers/customer-acceptance-transport.mjs",
            "--import",
            "tsx",
            "tests/helpers/delivery-restored-read.ts",
          ],
          {
            env: { ...process.env, DATABASE_URL: targetURL },
            input: JSON.stringify(snapshot),
            stdio: ["pipe", "inherit", "inherit"],
            timeout: 120000,
          },
        );
        assert.deepEqual(await databaseFingerprints(target), before);
        assert.deepEqual(await databaseFingerprints(db), before);
        console.log(
          "PASS DLV09 nonempty down refused, PG15 restore and fresh-process replays preserve both databases",
        );
      } finally {
        await target.end();
      }
    } finally {
      await owner.query(`DROP DATABASE "${name}"`);
    }
  } finally {
    await owner.end();
  }
}

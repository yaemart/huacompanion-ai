import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import type { Payload } from "payload";
import type pg from "pg";
import type { MigrateUpArgs } from "@payloadcms/db-postgres";
import { up, down } from "../../src/migrations/20261205_140000_catalog_version_retirement";
import { up as approvalUp } from "../../src/migrations/20261205_160000_catalog_version_approval";
import { catalogVersionCommand as command } from "../../src/server/catalog/pricing";
import { versionIntent } from "./version-command-fixtures";
import { databaseFingerprints } from "./database-fingerprints";
import type { RetireFixture } from "./version-retire-fixture";
export async function retireMigration(p: Payload, db: pg.Client, x: RetireFixture) {
  const actor = x.actors.get(x.manager.id)!;
  const oldBody = versionIntent("price", x.team.id, x.manager.id);
  const oldResult = await command(p, actor, oldBody);
  const args = { db: { execute: (s: string) => db.query(s) } } as unknown as MigrateUpArgs;
  const insert = (action: string) =>
    db.query(
      `INSERT INTO catalog_version_events
    (key,actor_id,team_id,price_id,cost_id,kind,action,operation_key,input_digest,epoch,result_digest,result)
    SELECT actor_id::text||':'||$1,actor_id,team_id,price_id,cost_id,kind,$2,$1,input_digest,epoch,result_digest,result
    FROM catalog_version_events LIMIT 1`,
      [randomUUID(), action],
    );
  const before = await databaseFingerprints(db);
  await down(args);
  await assert.rejects(
    () => insert("retire"),
    (e: unknown) => (e as { code: string }).code === "23514",
  );
  await up(args);
  await up(args);
  await assert.rejects(
    () => insert("approve"),
    (e: unknown) => (e as { code: string }).code === "23514",
  );
  assert.deepEqual(await databaseFingerprints(db), before);
  assert.deepEqual(await command(p, actor, oldBody), { ...oldResult, replayed: true });
  return async () => {
    const before = await databaseFingerprints(db);
    await assert.rejects(
      () => down(args),
      (e: unknown) => (e as { code: string }).code === "P0001",
    );
    for (const sql of [
      "DELETE FROM catalog_version_events",
      "UPDATE catalog_version_events SET action=action",
      "TRUNCATE catalog_version_events",
    ])
      await assert.rejects(
        () => db.query(sql),
        (e: unknown) => (e as { code: string }).code === "23514",
      );
    execFileSync(process.execPath, ["node_modules/payload/bin.js", "migrate"], {
      env: { ...process.env, APP_ENV: "migration-test" },
      stdio: "pipe",
      timeout: 120000,
    });
    assert.deepEqual(await databaseFingerprints(db), before);
    const target = await x.fresh();
    assert.equal((await command(p, actor, x.intent(target))).state, "retired");
    await approvalUp(args);
    console.log(
      "PASS retirement empty/old-event upgrade, SQL action guards, historical ACK, nonempty down refusal and repeated migration",
    );
  };
}

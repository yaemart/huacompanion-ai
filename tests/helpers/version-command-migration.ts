import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import type { MigrateUpArgs } from "@payloadcms/db-postgres";
import { databaseFingerprints } from "./database-fingerprints";
import { versionRecord, versionDraft } from "./version-storage-fixtures";
import { draftFixture } from "./capability-command-fixtures";
import { normalizeVersionRecord } from "../../src/lib/catalog-version-storage";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { up, down } from "../../src/migrations/20261205_110000_catalog_version_events";
import { up as approvalUp } from "../../src/migrations/20261205_160000_catalog_version_approval";
export async function versionCommandMigration(
  p: Payload,
  db: pg.Client,
  teamID: number,
  ownerID: number,
) {
  const body = {
    action: "create",
    operationKey: randomUUID(),
    expectedActorID: ownerID,
    teamID,
    expectedRevision: 0,
    reason: "Fictional historical PR203 receipt",
    draft: {
      ...draftFixture(),
      staff: ownerID,
      owner: ownerID,
      backup: null,
    },
  };
  const actor = { id: ownerID, collection: "staff" as const };
  const oldReceipt = await providerCapabilityCommand(p, actor, body);
  const historical = await p.create({
    collection: "catalog-price-versions",
    context: { versionStorageToken },
    data: normalizeVersionRecord("price", {
      ...versionRecord(),
      owner: ownerID,
      version: 7,
      definition: versionDraft("price", teamID),
    }),
  });
  const reviewer = (
    await p.find({ collection: "staff", limit: 1, depth: 0, where: { role: { equals: "admin" } } })
  ).docs[0];
  assert.ok(reviewer);
  const write = {
    collection: "catalog-price-versions" as const,
    id: historical.id,
    context: { versionStorageToken },
  };
  await p.update({ ...write, data: { state: "review", revision: 2 } });
  await p.update({
    ...write,
    data: {
      state: "effective",
      revision: 3,
      reviewedBy: reviewer.id,
      reviewedAt: "2026-12-05T00:00:00.000Z",
      reviewReason: "Fictional historical approval",
    },
  });
  await p.update({
    ...write,
    data: { state: "retired", revision: 4, retireReason: "Fictional historical retirement" },
  });
  const args = { db: { execute: (sql: string) => db.query(sql) } } as unknown as MigrateUpArgs;
  const old = await databaseFingerprints(db);
  for (let i = 0; i < 2; i++) {
    await down(args);
    await up(args);
    await approvalUp(args);
  }
  assert.deepEqual(
    await databaseFingerprints(db),
    old,
    "empty new events down/up preserves all PR203/204 rows",
  );
  assert.deepEqual(await providerCapabilityCommand(p, actor, body), {
    ...oldReceipt,
    replayed: true,
  });
  return async () => {
    const before = await databaseFingerprints(db);
    await assert.rejects(
      () => down(args),
      (e: unknown) => (e as { code: string }).code === "P0001",
    );
    for (const sql of [
      "UPDATE catalog_version_events SET action=action",
      "DELETE FROM catalog_version_events",
      "TRUNCATE catalog_version_events",
    ])
      await assert.rejects(
        () => db.query(sql),
        (e: unknown) => (e as { code: string }).code === "23514",
      );
    const keys = (
      await db.query(
        "SELECT confdeltype FROM pg_constraint WHERE conrelid='catalog_version_events'::regclass AND contype='f'",
      )
    ).rows;
    assert.equal(keys.length, 4);
    assert.ok(keys.every((k) => k.confdeltype === "r"));
    execFileSync(process.execPath, ["node_modules/payload/bin.js", "migrate"], {
      env: { ...process.env, APP_ENV: "migration-test" },
      stdio: "pipe",
      timeout: 120000,
    });
    await approvalUp(args);
    assert.deepEqual(
      await databaseFingerprints(db),
      before,
      "SQL immutable and repeated migrate preserve receipts/history",
    );
    assert.deepEqual(await providerCapabilityCommand(p, actor, body), {
      ...oldReceipt,
      replayed: true,
    });
    console.log(
      "PASS catalog event empty rollback/up twice, old capability ACK/version7 preservation, four RESTRICT FKs, immutable SQL, nonempty refusal and migrate replay",
    );
  };
}

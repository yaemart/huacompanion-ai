import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { AcceptanceFixture } from "./customer-acceptance-fixtures";
import { databaseFingerprints } from "./database-fingerprints";
import { acceptancePost, type acceptanceServer } from "./customer-acceptance-server";
import { customerAccessReleased } from "../../src/server/customer/access-release";

export async function acceptanceClosed(
  f: AcceptanceFixture,
  server: Awaited<ReturnType<typeof acceptanceServer>>,
  cutover: unknown,
  view: unknown,
) {
  const pool = (f.p.db as unknown as PostgresAdapter).pool;
  const before = await databaseFingerprints(pool);
  const name = process.env.HUA_CRM_RESTORE_SOURCE_DB!;
  const marker = process.env.HUA_CRM_RESTORE_RUN_ID!;
  await pool.query(`COMMENT ON DATABASE "${name}" IS NULL`);
  try {
    assert.equal(await customerAccessReleased(f.p), false);
    for (const command of [cutover, view])
      assert.equal((await acceptancePost("/api/customer/access", command, f.headers)).status, 503);
    assert.deepEqual(await databaseFingerprints(pool), before);
  } finally {
    await pool.query(`COMMENT ON DATABASE "${name}" IS 'hua-crm-restore:${marker}'`);
  }
  assert.equal(await customerAccessReleased(f.p), true, "no stale closed/open cache");
  for (const overrides of [
    { HUA_CRM_ACCEPTANCE: "false" },
    { APP_ENV: "trial" },
    { APP_ENV: "production" },
  ]) {
    await server.restart(overrides);
    for (const command of [cutover, view])
      assert.equal((await acceptancePost("/api/customer/access", command, f.headers)).status, 503);
    assert.deepEqual(await databaseFingerprints(pool), before);
  }
  await server.restart();
  const otherTeam = await f.p.create({
    collection: "teams",
    data: { name: "Fictional unrelated team" },
  });
  await f.p.update({
    collection: "inquiries",
    id: f.service.inquiry.id,
    req: { user: { ...f.admin, collection: "staff" } },
    data: { team: f.team.id, owner: null },
  });
  const outsider = await f.p.create({
    collection: "staff",
    req: { user: { ...f.admin, collection: "staff" } },
    data: {
      name: "Fictional outside operator",
      email: `${randomUUID()}@example.invalid`,
      password: f.password,
      role: "operations",
      team: otherTeam.id,
      active: true,
    },
  });
  const headers = await f.login(outsider);
  const protectedData = await databaseFingerprints(pool);
  assert.equal(
    (
      await acceptancePost(
        "/api/customer/access",
        { ...(view as object), expectedActorID: outsider.id },
        headers,
      )
    ).status,
    404,
  );
  assert.deepEqual(await databaseFingerprints(pool), protectedData);
  console.log(
    "PASS D4c revoked run ownership, runtime close, hosted/production contexts503 and cross-team original-key replay404 preserve business data",
  );
}

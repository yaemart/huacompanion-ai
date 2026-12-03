import assert from "node:assert/strict";
import { assertRestoreRunner } from "../../scripts/lib/customer-access-restore.mjs";
import { customerAccessReleased } from "../../src/server/customer/access-release";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { customerGrantAction } from "../../src/server/customer/access-command";
import { applyCustomerCutover } from "../../src/server/customer/access-cutover";
import { acceptanceServer } from "../helpers/customer-acceptance-server";
import { acceptanceNative } from "../helpers/customer-acceptance-native";

await assertRestoreRunner();
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
let server: Awaited<ReturnType<typeof acceptanceServer>> | undefined;
try {
  assert.equal(await customerAccessReleased(p), true, "runner-owned actual Payload may write");
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const before = await databaseFingerprints(pool);
  const vars = [
    ["APP_ENV", "trial"],
    ["APP_ENV", "production"],
    ["HUA_CRM_ACCEPTANCE", "false"],
    ["HUA_CRM_RESTORE_RUN_ID", "0".repeat(32)],
    ["HUA_CRM_RESTORE_SOURCE_DB", "hua_crm_test_" + "0".repeat(32)],
    ["DATABASE_URL", "postgresql://unusable:unused@127.0.0.1:1/foreign"],
  ];
  for (const [key, value] of vars) {
    const original = process.env[key];
    try {
      process.env[key] = value;
      assert.equal(await customerAccessReleased(p), false, key);
      for (const invoke of [customerGrantAction, applyCustomerCutover])
        await assert.rejects(
          () => invoke(p, { id: 1, headers: new Headers() }, {}),
          (e: unknown) => (e as { status: number }).status === 503,
        );
    } finally {
      process.env[key] = original;
    }
  }
  assert.deepEqual(await databaseFingerprints(pool), before);
  assert.equal(await customerAccessReleased(p), true);
  console.log(
    "PASS D4c actual pool/source/cluster gate; default, hosted and forged context reject product writes with zero changes",
  );
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  server = await acceptanceServer();
  await server.restart();
  await acceptanceNative(p);
} finally {
  await server?.close();
  await p.destroy();
}
process.exit(0);

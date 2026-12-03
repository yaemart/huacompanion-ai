import assert from "node:assert/strict";
import { assertRestoreRunner } from "../../scripts/lib/customer-access-restore.mjs";
import { customerAccessReleased } from "../../src/server/customer/access-release";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { customerGrantAction } from "../../src/server/customer/access-command";
import { applyCustomerCutover } from "../../src/server/customer/access-cutover";
import { acceptanceServer } from "../helpers/customer-acceptance-server";
import { acceptanceNative } from "../helpers/customer-acceptance-native";
import { acceptanceFixtures } from "../helpers/customer-acceptance-fixtures";
import { acceptanceRecovery } from "../helpers/customer-acceptance-recovery";
import { acceptanceRaces } from "../helpers/customer-acceptance-races";
import { acceptanceClosed } from "../helpers/customer-acceptance-closed";
import type { Payload } from "payload";
import { nativeClosure } from "../helpers/customer-acceptance-native-closure";
import { nativePool } from "../helpers/customer-acceptance-native-pool";
import { queuedGates } from "../helpers/customer-acceptance-queued-gates";
import { acceptanceClientBoundary } from "../helpers/customer-acceptance-client-boundary";

await assertRestoreRunner();
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
let server: Awaited<ReturnType<typeof acceptanceServer>> | undefined;
let shutdownPromise: Promise<void> | undefined;
const shutdown = () =>
  (shutdownPromise ??= (async () => {
    await server?.close();
    await p.destroy();
  })());
for (const [signal, code] of [
  ["SIGTERM", 143],
  ["SIGINT", 130],
] as const)
  process.once(signal, () => {
    void shutdown().then(
      () => process.exit(code),
      () => process.exit(1),
    );
  });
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
  const originalURL = process.env.DATABASE_URL!,
    originalName = process.env.HUA_CRM_RESTORE_SOURCE_DB!;
  const claimed = new URL(originalURL);
  claimed.pathname = "/hua_crm_test_" + "a".repeat(32);
  try {
    process.env.DATABASE_URL = claimed.toString();
    process.env.HUA_CRM_RESTORE_SOURCE_DB = claimed.pathname.slice(1);
    const wrongPool = new Proxy(pool, {
      get(target, key) {
        if (key === "options") return { ...target.options, connectionString: claimed.toString() };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    assert.equal(
      await customerAccessReleased({ db: { pool: wrongPool } } as unknown as Payload),
      false,
      "actual PG identity must reject a pool still connected to the original database despite claimed options",
    );
  } finally {
    process.env.DATABASE_URL = originalURL;
    process.env.HUA_CRM_RESTORE_SOURCE_DB = originalName;
  }
  assert.equal(await customerAccessReleased(p), true);
  console.log(
    "PASS D4c actual pool/source/cluster gate; default, hosted and forged context reject product writes with zero changes",
  );
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  await queuedGates(p);
  await nativeClosure(p);
  await nativePool(p);
  await acceptanceClientBoundary();
  server = await acceptanceServer();
  await server.restart();
  await acceptanceNative(p);
  const fixtures = await acceptanceFixtures(p);
  const originals = await acceptanceRecovery(fixtures, server);
  await acceptanceRaces(fixtures);
  await acceptanceClosed(fixtures, server, originals.cutover, originals.view);
} finally {
  await shutdown();
}
process.exit(0);

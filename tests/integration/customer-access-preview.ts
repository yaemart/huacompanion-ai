import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const { previewCustomerCutover } = await import("../../src/server/customer/access-preview");
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const password = randomUUID();
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional preview admin",
      email: `${randomUUID()}@example.invalid`,
      password,
      role: "admin",
      active: true,
    },
  });
  const login = await p.login({ collection: "staff", data: { email: admin.email, password } });
  const actor = { id: admin.id, headers: new Headers({ authorization: `JWT ${login.token}` }) };
  const customer = await p.create({
    collection: "customer-accounts",
    data: {
      email: `${randomUUID()}@example.invalid`,
      active: true,
      verifiedAt: new Date().toISOString(),
    },
  });
  const before = await databaseFingerprints(pool);
  const result = await previewCustomerCutover(p, actor, customer.id);
  assert.deepEqual(result.links, []);
  assert.deepEqual(result.cases, []);
  assert.deepEqual(result.blocked, []);
  assert.match(result.baselineDigest, /^[0-9a-f]{64}$/);
  assert.deepEqual(await databaseFingerprints(pool), before);
  console.log("PASS empty legacy preview: complete empty baseline, zero writes");
  const { testCutoverPreview } = await import("../helpers/customer-access-preview");
  await testCutoverPreview(p, admin, password, actor, customer.id);
} finally {
  await p.destroy();
}
process.exit(0);

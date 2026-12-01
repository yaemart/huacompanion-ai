import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { readStaffAccess } from "../../src/server/customer/access-staff";
import {
  previewImportedRevoke,
  executeImportedRevokeWithinTransaction,
} from "../../src/server/customer/access-imported";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { executeCutoverWithinTransaction } from "../../src/server/customer/access-cutover";
import { cutoverFixture } from "../helpers/customer-cutover-fixture";
import { databaseFingerprints } from "../helpers/database-fingerprints";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const password = randomUUID();
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional D2b admin",
      email: randomUUID() + "@example.invalid",
      password,
      role: "admin",
      active: true,
    },
  });
  const login = await p.login({ collection: "staff", data: { email: admin.email, password } });
  const actor = { id: admin.id, headers: new Headers({ authorization: "JWT " + login.token }) };
  const pool = (p.db as unknown as PostgresAdapter).pool;
  await (await import("../helpers/customer-grant-basis")).grantBasisCases(p, admin, actor);
  await (await import("../helpers/customer-crm-grant-basis")).crmGrantBasisCases(p, admin, actor);
  const f = await cutoverFixture(p, admin, actor);
  await accessTransaction(p, "cutover", (req) =>
    executeCutoverWithinTransaction(p, actor, f.command, req),
  );
  const before = await databaseFingerprints(pool);
  const preview = await previewImportedRevoke(p, actor, f.customer.id, f.links[0].id);
  assert.equal(preview.customerID, f.customer.id);
  assert.equal(preview.legacyLinkID, f.links[0].id);
  assert.equal(preview.changedCount, 2);
  assert.equal(preview.targets.length, 2);
  assert.match(preview.expectedDigest, /^[0-9a-f]{64}$/);
  assert.deepEqual(await databaseFingerprints(pool), before);
  const listing = await readStaffAccess(
    p,
    actor,
    f.customer.id,
    { kind: "inquiry", id: f.inquiry.id },
    { page: 1, limit: 25 },
  );
  assert.equal(listing.totalDocs, 1);
  assert.deepEqual(
    Object.keys(listing.docs[0]).sort(),
    [
      "grantID",
      "capability",
      "revision",
      "sourceID",
      "kind",
      "evidence",
      "reason",
      "grantedAt",
      "revokedAt",
    ].sort(),
  );
  const command = {
    action: "revoke-imported-link",
    customerID: f.customer.id,
    legacyLinkID: f.links[0].id,
    expectedDigest: preview.expectedDigest,
    operationKey: randomUUID(),
    expectedActorID: admin.id,
    reason: "Fictional reviewed imported revocation",
  };
  const apply = (raw: unknown) =>
    accessTransaction(p, "write", (req) =>
      executeImportedRevokeWithinTransaction(p, actor, raw, req),
    );
  const result = await apply(command);
  assert.equal(result.length, 2);
  assert.equal(
    result.reduce((n, r) => n + r.changedCount, 0),
    2,
  );
  const after = await databaseFingerprints(pool);
  assert.deepEqual(
    await apply(command),
    result.map((r) => ({ ...r, replayed: true })),
  );
  assert.deepEqual(await databaseFingerprints(pool), after);
  await assert.rejects(() => apply({ ...command, reason: "Fictional changed retry body" }), {
    status: 409,
  });
  assert.deepEqual(await databaseFingerprints(pool), after);
  await (await import("../helpers/customer-imported-input")).importedInputGuards(p, admin, actor);
  await (await import("../helpers/customer-imported-cases")).importedCases(p, admin, actor);
  await (await import("../helpers/customer-imported-races")).importedRaces(p, admin, actor);
  await (await import("../helpers/customer-imported-authority")).importedAuthority(p, admin, actor);
  await (await import("../helpers/customer-imported-review")).importedReview(p, admin, actor);
  await (await import("../helpers/customer-access-lookup")).lookupCases(p, admin, actor);
  await (await import("../helpers/customer-access-review")).bindingReview(p, admin, actor);
  console.log(
    "PASS D2b imported preview, target source list, atomic revoke and original-key replay",
  );
} finally {
  await p.destroy();
}

process.exit(0);

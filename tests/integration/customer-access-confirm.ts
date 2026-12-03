import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { confirmFixture } from "../helpers/customer-confirm-fixture";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const { confirmAccessQuote } = await import("../../src/server/customer/business-confirm");
  const { confirmQuote } = await import("../../src/server/business/service");
  const password = randomUUID();
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional confirm admin",
      email: `${randomUUID()}@example.invalid`,
      password,
      role: "admin",
      active: true,
    },
  });
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  const f = await confirmFixture(p, admin),
    pool = (p.db as unknown as PostgresAdapter).pool;
  const result = await confirmAccessQuote(p, f.customer.identity, f.input);
  assert.deepEqual(result, { case: f.c.id, quote: f.quote.id });
  const quote = await p.findByID({ collection: "service-quotes", id: f.quote.id, depth: 0 });
  assert.equal(quote.status, "accepted");
  assert.equal(quote.confirmedBy, f.customer.account.id);
  const c = await p.findByID({ collection: "service-cases", id: f.c.id, depth: 0 });
  assert.equal(c.stage, "accepted");
  assert.equal(c.revision, 2);
  assert.equal(c.acceptedQuote, f.quote.id);
  assert.equal(c.resourceConfirmed, false);
  const before = await databaseFingerprints(pool);
  assert.deepEqual(await confirmQuote(p, f.customer.identity, f.input), {
    ...result,
    duplicate: true,
  });
  assert.deepEqual(
    await confirmQuote(p, f.customer.identity, { ...f.input, key: f.input.key.toUpperCase() }),
    { ...result, duplicate: true },
  );
  assert.deepEqual(await databaseFingerprints(pool), before);
  assert.equal(
    (await p.count({ collection: "service-events", where: { serviceCase: { equals: f.c.id } } }))
      .totalDocs,
    1,
  );
  assert.equal(
    (
      await p.count({
        collection: "customer-access-receipts",
        where: { customer: { equals: f.customer.account.id } },
      })
    ).totalDocs,
    1,
  );
  await assert.rejects(
    () =>
      confirmQuote(p, f.customer.identity, {
        ...f.input,
        expectedQuoteUpdatedAt: new Date(0).toISOString(),
      }),
    { status: 409 },
  );
  await assert.rejects(() => confirmQuote(p, { id: f.customer.account.id }, f.input), {
    status: 401,
  });
  assert.deepEqual(await databaseFingerprints(pool), before);
  const login = await p.login({ collection: "staff", data: { email: admin.email, password } });
  const actor = { id: admin.id, headers: new Headers({ authorization: `JWT ${login.token}` }) };
  await (await import("../helpers/customer-legacy-confirm")).legacyConfirm(p, admin);
  await (await import("../helpers/customer-legacy-races")).legacyRaces(p, admin);
  await (await import("../helpers/customer-confirm-review")).confirmReview(p, admin, actor);
  await (await import("../helpers/customer-confirm-cases")).confirmCases(p, admin, actor);
  await (await import("../helpers/customer-confirm-races")).confirmRaces(p, admin);
  await (await import("../helpers/customer-confirm-recovery")).confirmRecovery(p, admin);
  console.log(
    "PASS B3b confirm: original event and quote mutations once, strict receipt replay, normalized UUID and current session required",
  );
} finally {
  await p.destroy();
}
process.exit(0);

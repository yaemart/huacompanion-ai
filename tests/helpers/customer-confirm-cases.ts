import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { confirmFixture } from "./customer-confirm-fixture";
import { businessCustomer, businessCase, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import {
  confirmAccessQuote,
  confirmAccessWithinTransaction,
} from "../../src/server/customer/business-confirm";
import { confirmQuote, businessTransaction } from "../../src/server/business/service";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { previewCustomerCutover } from "../../src/server/customer/access-preview";
import { executeCutoverWithinTransaction } from "../../src/server/customer/access-cutover";
export async function confirmCases(
  p: Payload,
  admin: Staff,
  actor: { id: number; headers: Headers },
) {
  const pool = (p.db as unknown as PostgresAdapter).pool,
    f = await confirmFixture(p, admin);
  const viewOnly = await businessCustomer(p),
    outsider = await businessCustomer(p);
  await businessGrant(p, admin, viewOnly.account.id, "service-case", f.c.id);
  const before = await databaseFingerprints(pool);
  for (const raw of [
    null,
    [],
    {},
    { ...f.input, action: "approve" },
    { ...f.input, extra: true },
    { ...f.input, quote: String(f.quote.id) },
    { ...f.input, quote: 2147483648 },
    { ...f.input, key: "bad" },
    { ...f.input, key: "non-uuid-existing-pattern" },
    { ...f.input, expectedQuoteUpdatedAt: "2026" },
    { ...f.input, expectedQuoteUpdatedAt: "2026-02-31T00:00:00.000Z" },
  ]) {
    await assert.rejects(() => confirmAccessQuote(p, f.customer.identity, raw), { status: 400 });
  }
  await assert.rejects(
    () =>
      confirmAccessQuote(p, f.customer.identity, {
        ...f.input,
        expectedCustomerID: admin.id + 100000,
      }),
    { status: 403 },
  );
  await assert.rejects(() => confirmAccessWithinTransaction(p, f.customer.identity, f.input, {}), {
    status: 503,
  });
  await assert.rejects(
    () =>
      businessTransaction(p, (req) =>
        confirmAccessWithinTransaction(p, f.customer.identity, f.input, req),
      ),
    { status: 503 },
  );
  await assert.rejects(
    () =>
      accessTransaction(p, "read", (req) =>
        confirmAccessWithinTransaction(p, f.customer.identity, f.input, req),
      ),
    { status: 503 },
  );
  assert.deepEqual(await databaseFingerprints(pool), before);
  for (const customer of [viewOnly, outsider]) {
    await assert.rejects(
      () =>
        confirmAccessQuote(p, customer.identity, {
          ...f.input,
          key: randomUUID(),
          expectedCustomerID: customer.account.id,
        }),
      { status: 404 },
    );
  }
  assert.deepEqual(await databaseFingerprints(pool), before);
  for (const mode of ["withdrawn", "expired", "unsent", "paused"]) {
    const x = await confirmFixture(p, admin);
    if (mode === "paused")
      await p.update({ collection: "service-cases", id: x.c.id, data: { stage: "paused" } });
    else
      await p.update({
        collection: "service-quotes",
        id: x.quote.id,
        data:
          mode === "withdrawn"
            ? { status: "withdrawn" }
            : mode === "expired"
              ? { expiresAt: new Date(0).toISOString() }
              : { sentAt: null },
      });
    const current = await p.findByID({ collection: "service-quotes", id: x.quote.id, depth: 0 });
    const snapshot = await databaseFingerprints(pool);
    await assert.rejects(
      () =>
        confirmAccessQuote(p, x.customer.identity, {
          ...x.input,
          expectedQuoteUpdatedAt: current.updatedAt,
        }),
      { status: mode === "unsent" ? 404 : 409 },
    );
    assert.deepEqual(await databaseFingerprints(pool), snapshot, `current-version ${mode}`);
  }
  for (const fault of [
    "service-quotes",
    "service-cases",
    "service-events",
    "workflow-events",
    "customer-access-receipts",
  ]) {
    const x = await confirmFixture(p, admin),
      snapshot = await databaseFingerprints(pool);
    const broken = new Proxy(p, {
      get(target, key) {
        if (key !== "create" && key !== "update") return Reflect.get(target, key);
        return (args: Parameters<Payload["create"]>[0]) => {
          if (args.collection === fault) throw Error(`Fictional write failure ${fault}`);
          return key === "create"
            ? target.create(args)
            : target.update(args as Parameters<Payload["update"]>[0]);
        };
      },
    });
    await assert.rejects(
      () => confirmAccessQuote(broken, x.customer.identity, x.input),
      /Fictional write failure/,
    );
    assert.deepEqual(await databaseFingerprints(pool), snapshot, `rollback ${fault}`);
  }
  const otherCase = await businessCase(p, admin);
  await businessGrant(p, admin, f.customer.account.id, "service-case", otherCase.c.id);
  await businessGrant(
    p,
    admin,
    f.customer.account.id,
    "service-case",
    otherCase.c.id,
    "confirm-quote",
  );
  await confirmAccessQuote(p, f.customer.identity, f.input);
  const committed = await databaseFingerprints(pool);
  await assert.rejects(
    () =>
      confirmAccessQuote(p, f.customer.identity, {
        ...f.input,
        quote: otherCase.quote.id,
        expectedQuoteUpdatedAt: otherCase.quote.updatedAt,
      }),
    { status: 409 },
  );
  await assert.rejects(
    () => confirmAccessQuote(p, f.customer.identity, { ...f.input, key: randomUUID() }),
    { status: 409 },
  );
  assert.deepEqual(await databaseFingerprints(pool), committed);
  const receipt = (
    await p.find({
      collection: "customer-access-receipts",
      where: { customer: { equals: f.customer.account.id } },
      depth: 0,
    })
  ).docs[0];
  for (const result of [
    {},
    { case: f.c.id, quote: f.quote.id },
    { ...(receipt.result as object), extra: true },
    { ...(receipt.result as object), eventID: 999999 },
  ]) {
    await pool.query("UPDATE customer_access_receipts SET result=$1 WHERE id=$2", [
      JSON.stringify(result ?? {}),
      receipt.id,
    ]);
    const snapshot = await databaseFingerprints(pool);
    await assert.rejects(() => confirmAccessQuote(p, f.customer.identity, f.input), {
      status: 503,
    });
    assert.deepEqual(await databaseFingerprints(pool), snapshot);
  }
  await pool.query("UPDATE customer_access_receipts SET result=$1 WHERE id=$2", [
    JSON.stringify(receipt.result),
    receipt.id,
  ]);
  await p.update({
    collection: "customer-grant-sources",
    id: f.confirm.source.id,
    context: { customerAccessWriteToken },
    data: {
      revokedAt: new Date().toISOString(),
      revokedBy: admin.id,
      revocationReason: "Fictional replay authority removed",
    },
  });
  const revoked = await databaseFingerprints(pool);
  await assert.rejects(() => confirmAccessQuote(p, f.customer.identity, f.input), { status: 404 });
  assert.deepEqual(await databaseFingerprints(pool), revoked);
  const legacy = await businessCustomer(p, false),
    old = await businessCase(p, admin);
  await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: legacy.account.id,
      inquiry: old.inquiry.id,
      active: true,
      verificationReason: "Fictional legacy confirmation verification",
      verifiedBy: admin.id,
      verifiedAt: new Date().toISOString(),
      dedupe: randomUUID(),
    },
  });
  const legacyKey = "legacy-confirm-" + "a".repeat(60);
  await confirmQuote(p, legacy.identity, { quote: old.quote.id, key: legacyKey });
  const preview = await previewCustomerCutover(p, actor, legacy.account.id);
  await accessTransaction(p, "cutover", (req) =>
    executeCutoverWithinTransaction(
      p,
      actor,
      {
        action: "apply-cutover",
        operationKey: randomUUID(),
        expectedActorID: admin.id,
        customerID: legacy.account.id,
        baselineDigest: preview.baselineDigest,
        reason: "Fictional explicit conversion approval",
        confirmations: [
          { caseID: old.c.id, evidence: "Fictional explicit quote confirmation authority" },
        ],
      },
      req,
    ),
  );
  const oldQuote = await p.findByID({ collection: "service-quotes", id: old.quote.id, depth: 0 });
  const oldInput = {
    action: "confirm" as const,
    quote: old.quote.id,
    key: legacyKey,
    expectedCustomerID: legacy.account.id,
    expectedQuoteUpdatedAt: oldQuote.updatedAt,
  };
  await businessGrant(p, admin, legacy.account.id, "service-case", otherCase.c.id);
  await businessGrant(p, admin, legacy.account.id, "service-case", otherCase.c.id, "confirm-quote");
  const conflictBefore = await databaseFingerprints(pool);
  await assert.rejects(
    () =>
      confirmAccessQuote(p, legacy.identity, {
        ...oldInput,
        quote: otherCase.quote.id,
        expectedQuoteUpdatedAt: otherCase.quote.updatedAt,
      }),
    { status: 409 },
  );
  assert.deepEqual(await databaseFingerprints(pool), conflictBefore);
  const oldBefore = await databaseFingerprints(pool),
    tables = oldBefore.filter((t) => t.table !== "customer_access_receipts");
  assert.deepEqual(await confirmAccessQuote(p, legacy.identity, oldInput), {
    case: old.c.id,
    quote: old.quote.id,
    duplicate: true,
  });
  assert.deepEqual(await databaseFingerprints(pool, tables), tables);
  const oldAfter = await databaseFingerprints(pool);
  assert.deepEqual(await confirmAccessQuote(p, legacy.identity, oldInput), {
    case: old.c.id,
    quote: old.quote.id,
    duplicate: true,
  });
  assert.deepEqual(await databaseFingerprints(pool), oldAfter);
  await assert.rejects(
    () =>
      confirmAccessQuote(p, legacy.identity, {
        ...oldInput,
        expectedQuoteUpdatedAt: new Date(0).toISOString(),
      }),
    { status: 409 },
  );
  assert.equal(
    (await p.count({ collection: "service-events", where: { serviceCase: { equals: old.c.id } } }))
      .totalDocs,
    1,
  );
  const lost = await confirmFixture(p, admin);
  await confirmAccessQuote(p, lost.customer.identity, lost.input);
  await pool.query("DELETE FROM customer_access_receipts WHERE customer_id=$1", [
    lost.customer.account.id,
  ]);
  const missing = await databaseFingerprints(pool);
  await assert.rejects(() => confirmAccessQuote(p, lost.customer.identity, lost.input), {
    status: 503,
  });
  assert.deepEqual(await databaseFingerprints(pool), missing);
  console.log(
    "PASS B3b cases: strict command/guards, whole-table rollback, no-op/conflicts, malformed proof, current authority, legacy event-only recovery and missing receipt503",
  );
}

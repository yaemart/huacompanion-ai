import assert from "node:assert/strict";
import pg from "pg";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { quotePrivateFixture } from "../helpers/quote-private-fixture";
import { quoteEvidenceFixture } from "../helpers/quote-evidence-fixture";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { businessCustomer } from "../helpers/customer-business-fixture";
import type { PayloadRequest } from "payload";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let payload: Awaited<ReturnType<typeof import("payload").getPayload>> | undefined;
try {
  for (const table of ["service_quote_v3_review_proofs", "service_quote_v3_receipts"])
    assert.ok(
      (await db.query("SELECT to_regclass($1) AS t", [table])).rows[0].t,
      "evidence migration must create " + table,
    );
  const { getPayload, handleEndpoints } = await import("payload");
  const p = (payload = await getPayload({
    config: (await import("../../src/payload.config")).default,
  }));
  const f = await quotePrivateFixture(p),
    x = await quoteEvidenceFixture(f);
  const { insertQuoteV3Evidence } =
    await import("../../src/server/business/quote-v3-evidence-storage");
  const { quoteV3StorageSession } = await import("../../src/cms/business/quote-v3-trusted");
  const baseMigration = await import("../../src/migrations/20261209_140000_quote_v3_evidence");
  const reasonMigration =
    await import("../../src/migrations/20261212_040000_quote_v3_lifecycle_reasons");
  const migration = {
    down: baseMigration.down,
    up: async (args: Parameters<typeof baseMigration.up>[0]) => {
      await baseMigration.up(args);
      await reasonMigration.up(args);
    },
  };
  const args = { db: { execute: (sql: string) => db.query(sql) } } as never;
  const before = await databaseFingerprints(db);
  for (let i = 0; i < 2; i++) {
    await migration.down(args);
    await migration.up(args);
    assert.deepEqual(await databaseFingerprints(db), before);
  }
  async function denied(fn: () => Promise<unknown>) {
    const original = await databaseFingerprints(db);
    await assert.rejects(fn, (error: unknown) => {
      const e = error as { code?: string; cause?: { code?: string } };
      const code = e.cause?.code ?? e.code;
      if (code)
        assert.ok(/^23|^P0001$/.test(code), "unexpected SQL error must not mask binding: " + code);
      return true;
    });
    assert.deepEqual(
      await databaseFingerprints(db),
      original,
      "rejection must preserve every table",
    );
  }
  const b = await f.transaction((req) => x.quote(req, f.admin.id, true));
  await migration.down(args);
  const predecessor = await databaseFingerprints(db);
  await migration.up(args);
  assert.deepEqual(await databaseFingerprints(db, predecessor), predecessor);
  await migration.down(args);
  await db.query("BEGIN");
  await db.query("SELECT set_config('hua.quote_v3_write','on',true)");
  await db.query("UPDATE service_quotes SET review_status='approved' WHERE id=$1", [b.quote.id]);
  await db.query("COMMIT");
  const unproven = await databaseFingerprints(db);
  await db.query("BEGIN");
  try {
    await assert.rejects(
      () => migration.up(args),
      (error: unknown) => {
        assert.equal((error as { code: string }).code, "23514");
        assert.match((error as Error).message, /forward evidence repair/);
        return true;
      },
    );
  } finally {
    await db.query("ROLLBACK");
  }
  assert.deepEqual(await databaseFingerprints(db), unproven);
  assert.equal(
    (await db.query("SELECT review_status FROM service_quotes WHERE id=$1", [b.quote.id])).rows[0]
      .review_status,
    "approved",
  );
  assert.equal(
    (await db.query("SELECT to_regclass('service_quote_v3_review_proofs') t")).rows[0].t,
    null,
  );
  // Restore ONLY the fictional fixture after proving migration preserved its unproven approval.
  await db.query("BEGIN");
  await db.query("SELECT set_config('hua.quote_v3_write','on',true)");
  await db.query("UPDATE service_quotes SET review_status=NULL WHERE id=$1", [b.quote.id]);
  await db.query("COMMIT");
  await migration.up(args);
  console.log(
    "PASS committed predecessor upgrade/refusal, data preserved before explicit fixture reset",
  );
  const e = await x.event(b);
  await (await import("../helpers/quote-evidence-review")).quoteEvidenceReview(f, x, db, b);
  const proof = x.proof(b, e.row.id),
    receipt = x.receipt(b, e);
  async function raw(
    req: PayloadRequest,
    kind: "review" | "receipt",
    input: typeof proof | typeof receipt,
  ) {
    await (
      await quoteV3StorageSession(p, req)
    ).execute("SELECT set_config('hua.quote_v3_evidence','on',true)");
    return p.db.create({
      collection:
        kind === "review" ? "service-quote-v3-review-proofs" : "service-quote-v3-receipts",
      req,
      data: {
        ...input,
        ...("result" in input.record ? { event: input.record.result.eventID } : {}),
      },
    });
  }
  // Run all target negatives before the first valid insert, so uniqueness cannot mask a wrong binding.
  for (const mutate of [
    (v: typeof proof) => {
      v.record.privateIntentDigest = "0".repeat(64);
    },
    (v: typeof proof) => {
      v.record.costDigest = "0".repeat(64);
    },
    (v: typeof proof) => {
      v.record.publicFingerprint = "0".repeat(64);
    },
    (v: typeof proof) => {
      v.record.required.unknownCost = [];
    },
    (v: typeof proof) => {
      v.record.confirmed.responsibility = [];
    },
    (v: typeof proof) => {
      v.record.confirmed.unknownCost.push(v.record.confirmed.unknownCost[0]);
    },
    (v: typeof proof) => {
      v.record.reason = " ";
    },
    (v: typeof proof) => {
      Reflect.set(v.record, "selfReview", "false");
    },
    (v: typeof proof) => {
      v.reviewer = f.operator.id;
    },
    (v: typeof proof) => {
      v.record.selfReview = true;
    },
    (v: typeof proof) => {
      Reflect.set(v.record, "unexpected", "PRIVATE forbidden");
    },
  ])
    for (const direct of [false, true])
      await denied(() =>
        f.transaction(async (req) => {
          const v = structuredClone(proof);
          mutate(v);
          if (direct) await raw(req, "review", v);
          else await insertQuoteV3Evidence(p, req, "review", v);
        }),
      );
  const other = await f.transaction((req) => x.quote(req));
  const otherEvent = await x.event(other);
  for (const eventID of [
    otherEvent.row.id,
    (await x.event(b, undefined, x.manager.id, "send", "sent")).row.id,
  ])
    await denied(() =>
      f.transaction((req) =>
        insertQuoteV3Evidence(p, req, "review", { ...proof, reviewEvent: eventID }),
      ),
    );
  const foreignTeam = await p.create({
    collection: "teams",
    data: { name: "Fictional foreign evidence" },
  });
  const outsider = await p.create({
    collection: "staff",
    user: f.admin,
    data: {
      name: "Fictional foreign reviewer",
      email: `evidence-${Date.now()}@example.invalid`,
      password: "fictional-long-password-123",
      role: "manager",
      active: true,
      team: foreignTeam.id,
    },
  });
  const foreignEvent = await x.event(b, undefined, outsider.id);
  await denied(() =>
    f.transaction((req) =>
      insertQuoteV3Evidence(p, req, "review", x.proof(b, foreignEvent.row.id, outsider.id)),
    ),
  );
  const id = await f.transaction((req) => insertQuoteV3Evidence(p, req, "review", proof));
  assert.deepEqual(
    (await db.query("SELECT record FROM service_quote_v3_review_proofs WHERE id=$1", [id])).rows[0]
      .record,
    proof.record,
  );
  await denied(() => f.transaction((req) => insertQuoteV3Evidence(p, req, "review", proof)));
  console.log(
    "PASS exact private/cost digests and required sets, precise event/reviewer/team, independent uniqueness",
  );
  for (const mutate of [
    (v: typeof receipt) => {
      v.record.principalID = f.admin.id;
    },
    (v: typeof receipt) => {
      v.staff = f.admin.id;
      v.record.principalID = f.admin.id;
    },
    (v: typeof receipt) => {
      v.quote = other.quote.id;
      v.record.result.quote = other.quote.id;
    },
    (v: typeof receipt) => {
      v.record.result.eventID = otherEvent.row.id;
    },
    (v: typeof receipt) => {
      v.record.result.quoteRevision = (v.record.result.quoteRevision ?? 0) + 1;
    },
    (v: typeof receipt) => {
      v.record.protocolDomain = "customer-access-v1";
    },
    (v: typeof receipt) => {
      Reflect.set(v.record.result, "duplicate", true);
    },
    (v: typeof receipt) => {
      v.record.action = "confirm";
    },
    (v: typeof receipt) => {
      v.operationKey = "00000000-0000-4000-8000-000000000000";
    },
  ])
    for (const direct of [false, true])
      await denied(() =>
        f.transaction(async (req) => {
          const v = structuredClone(receipt);
          mutate(v);
          if (direct) await raw(req, "receipt", v);
          else await insertQuoteV3Evidence(p, req, "receipt", v);
        }),
      );
  const receiptID = await f.transaction((req) => insertQuoteV3Evidence(p, req, "receipt", receipt));
  assert.deepEqual(
    (await db.query("SELECT record FROM service_quote_v3_receipts WHERE id=$1", [receiptID]))
      .rows[0].record,
    receipt.record,
  );
  await denied(() => f.transaction((req) => insertQuoteV3Evidence(p, req, "receipt", receipt)));
  const rejectedEvent = await x.event(b, undefined, x.manager.id, "review", "rejected");
  await f.transaction((req) =>
    insertQuoteV3Evidence(
      p,
      req,
      "review",
      x.proof(b, rejectedEvent.row.id, x.manager.id, "rejected"),
    ),
  );
  const selfEvent = await x.event(b, undefined, f.admin.id);
  await f.transaction((req) =>
    insertQuoteV3Evidence(
      p,
      req,
      "review",
      x.proof(b, selfEvent.row.id, f.admin.id, "approved", true),
    ),
  );
  const stageEvent = await x.event(null, undefined, x.manager.id, "stage", "paused");
  await f.transaction((req) =>
    insertQuoteV3Evidence(
      p,
      req,
      "receipt",
      x.receipt(null, stageEvent, x.manager.id, null, "stage"),
    ),
  );
  const customer = await businessCustomer(p);
  const customerEvent = await x.event(b, undefined, 0, "confirm", "accepted", customer.account.id);
  await p.update({
    collection: "service-events",
    id: customerEvent.row.id,
    data: { dedupe: `quote-v3:customer:${customer.account.id}:${e.operationKey}` },
  });
  customerEvent.operationKey = e.operationKey;
  const customerReceipt = x.receipt(b, customerEvent, null, customer.account.id, "confirm");
  const otherCustomer = await businessCustomer(p);
  for (const mutate of [
    (v: typeof customerReceipt) => {
      v.customer = otherCustomer.account.id;
      v.record.principalID = otherCustomer.account.id;
    },
    (v: typeof customerReceipt) => {
      Reflect.set(v.record.result, "fingerprint", "0".repeat(64));
    },
    (v: typeof customerReceipt) => {
      Reflect.set(v.record, "epoch", 1);
    },
  ])
    for (const direct of [false, true])
      await denied(() =>
        f.transaction(async (req) => {
          const v = structuredClone(customerReceipt);
          mutate(v);
          if (direct) await raw(req, "receipt", v);
          else await insertQuoteV3Evidence(p, req, "receipt", v);
        }),
      );
  await f.transaction((req) =>
    insertQuoteV3Evidence(
      p,
      req,
      "receipt",
      x.receipt(b, customerEvent, null, customer.account.id, "confirm"),
    ),
  );
  console.log(
    "PASS immutable original receipts, staff/customer/stage result forms, appended reviews and explicit admin exception",
  );
  const known = await f.cost();
  await f.transaction(async (req) => {
    const knownBundle = await x.quote(req, f.admin.id, true, known);
    const event = await x.event(knownBundle, req);
    const saved = await insertQuoteV3Evidence(p, req, "review", x.proof(knownBundle, event.row.id));
    assert.ok(saved);
    await insertQuoteV3Evidence(p, req, "receipt", x.receipt(knownBundle, event));
  });
  const own = await f.transaction((req) => x.quote(req, x.manager.id));
  const ownEvent = await x.event(own);
  for (const flag of [true, false])
    await denied(() =>
      f.transaction((req) =>
        insertQuoteV3Evidence(
          p,
          req,
          "review",
          x.proof(own, ownEvent.row.id, x.manager.id, "approved", flag),
        ),
      ),
    );
  console.log(
    "PASS complete-cost multi-line evidence shares one req; ordinary drafter self-review denied; same key across principal kinds isolated",
  );
  for (const collection of [
    "service-quote-v3-review-proofs",
    "service-quote-v3-receipts",
  ] as const) {
    for (const fn of [
      () => p.find({ collection }),
      () => p.count({ collection }),
      () => p.findDistinct({ collection, field: "quote" }),
      () => p.findByID({ collection, id, depth: 4 }),
      () => p.findVersions({ collection }),
      () => p.delete({ collection, id }),
    ])
      await denied(fn);
    const fingerprints = await databaseFingerprints(db);
    for (const method of ["GET", "POST", "PATCH", "DELETE"])
      for (const path of [
        collection,
        `${collection}/${id}`,
        `${collection}/${id}/versions?depth=4`,
      ]) {
        const response = await handleEndpoints({
          config: p.config,
          request: new Request(`http://localhost/api/${path}`, { method }),
        });
        assert.equal(response.status, 501);
        assert.ok(!(await response.text()).includes(proof.record.reason));
      }
    assert.deepEqual(await databaseFingerprints(db), fingerprints);
  }
  for (const table of ["service_quote_v3_review_proofs", "service_quote_v3_receipts"])
    for (const sql of [
      `UPDATE ${table} SET id=id+1000`,
      `UPDATE ${table} SET quote_id=${other.quote.id}`,
      `UPDATE ${table} SET record='{}'::jsonb`,
      `DELETE FROM ${table}`,
      `TRUNCATE ${table}`,
    ])
      await denied(() => db.query(sql));
  for (const sql of [
    `UPDATE service_events SET detail='{}'::jsonb WHERE id=${e.row.id}`,
    `DELETE FROM service_events WHERE id=${e.row.id}`,
    "TRUNCATE service_events CASCADE",
    `DELETE FROM service_quotes WHERE id=${b.quote.id}`,
    "TRUNCATE service_quotes CASCADE",
  ])
    await denied(() => db.query(sql));
  await denied(async () => {
    await db.query("BEGIN");
    try {
      await migration.down(args);
    } finally {
      await db.query("ROLLBACK");
    }
  });
  await denied(() => insertQuoteV3Evidence(p, {} as PayloadRequest, "review", proof));
  console.log(
    "PASS LocalAPI/depth/REST/history denial, frozen event anchors, delete/TRUNCATE/nonempty down, zero writes",
  );
} finally {
  await payload?.destroy?.();
  await db.end();
}
process.exit(0);

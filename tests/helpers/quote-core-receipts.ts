import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createLocalReq, logoutOperation, type PayloadRequest } from "payload";
import type pg from "pg";
import { sql, type PostgresAdapter } from "@payloadcms/db-postgres";
import { executeSQL } from "../../src/server/db-types";
import {
  quoteV3Transaction,
  quoteV3Session,
  registerQuoteV3CommitVerification,
  QuoteV3CommitUnknown,
} from "../../src/server/business/quote-v3-transaction";
import {
  readQuoteV3Receipt,
  writeQuoteV3Receipt,
} from "../../src/server/business/quote-v3-receipts";
import { authenticateCrm } from "../../src/server/crm/access";
import { parseQuoteV3StaffCommand, parseQuoteV3Confirm } from "../../src/lib/quote-v3-protocol";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { businessGrant } from "./customer-business-fixture";
import { quoteEvidenceFixture } from "./quote-evidence-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { quoteReceiptProcessReplay } from "./quote-receipt-process-replay";
import { relationID } from "../../src/cms/access";
import { quoteReceiptReview } from "./quote-receipt-review";
import type { quotePrivateFixture } from "./quote-private-fixture";
import type { quoteCoreAuth } from "./quote-core-auth";

export async function quoteCoreReceipts(
  f: Awaited<ReturnType<typeof quotePrivateFixture>>,
  db: pg.Client,
  a: Awaited<ReturnType<typeof quoteCoreAuth>>,
) {
  const p = f.p,
    x = await quoteEvidenceFixture(f),
    adapter = p.db as unknown as PostgresAdapter;
  const stageBody = (key: string) =>
    JSON.stringify(
      parseQuoteV3StaffCommand(
        {
          protocol: "quote-v3",
          action: "stage",
          expectedActorID: a.staff.id,
          caseID: f.f.c.id,
          expectedCaseRevision: 1,
          operationKey: key,
          stage: "paused",
          reason: "PRIVATE fixture command basis",
        },
        new Date().toISOString(),
      ),
    );
  async function saveStage(afterReceipt?: (req: PayloadRequest) => void) {
    let body = "";
    const result = await quoteV3Transaction(p, async (req) => {
      const e = await x.event(null, req, a.staff.id, "stage", "paused");
      body = stageBody(e.operationKey);
      const result = { case: f.f.c.id, quote: null, quoteRevision: null, eventID: e.row.id };
      await writeQuoteV3Receipt(p, a.actor, body, result, req);
      afterReceipt?.(req);
      return result;
    });
    return { body, result };
  }
  const first = await saveStage();
  const read = (body = first.body) =>
    quoteV3Transaction(p, (req) => readQuoteV3Receipt(p, a.actor, body, req), { readOnly: true });
  let stable = await databaseFingerprints(db);
  assert.deepEqual(await read(), first.result);
  assert.deepEqual(await read(), first.result);
  assert.deepEqual(await databaseFingerprints(db), stable);
  await quoteReceiptProcessReplay(f, db, a, first);
  assert.equal(await read(stageBody(randomUUID())), null);
  const changed = JSON.parse(first.body);
  changed.reason = "different body";
  await assert.rejects(() => read(JSON.stringify(changed)), { status: 409 });
  await assert.rejects(() => readQuoteV3Receipt(p, a.actor, first.body, {} as never), {
    status: 503,
  });
  await quoteV3Transaction(
    p,
    async (req) => {
      await assert.rejects(() => writeQuoteV3Receipt(p, a.actor, first.body, first.result, req), {
        status: 503,
      });
    },
    { readOnly: true },
  );
  const row = (
    await db.query("SELECT * FROM service_quote_v3_receipts WHERE staff_id=$1", [a.staff.id])
  ).rows[0];
  const h = (domain: string, ...values: unknown[]) =>
    createHmac("sha256", p.secret)
      .update(JSON.stringify([domain, ...values]))
      .digest("hex");
  assert.equal(row.record.epoch, h("quote-v3-receipt-epoch"));
  assert.equal(
    row.record.inputDigest,
    h(
      "quote-v3-receipt-input",
      "staff",
      a.staff.id,
      JSON.parse(first.body).operationKey,
      first.body,
    ),
  );
  assert.notEqual(row.record.epoch, h("customer-access-epoch-v1"));
  assert.equal("duplicate" in row.record.result, false);
  assert.equal(JSON.stringify(row).includes("PRIVATE fixture command basis"), false);
  const event = (await db.query("SELECT * FROM service_events WHERE id=$1", [row.event_id]))
    .rows[0];
  assert.equal(
    row.record.resultDigest,
    h(
      "quote-v3-receipt-result",
      row.service_case_id,
      null,
      row.event_id,
      a.staff.id,
      null,
      row.operation_key,
      "quote-v3",
      "staff",
      a.staff.id,
      "stage",
      row.record.inputDigest,
      row.record.epoch,
      [f.f.c.id, null, null, first.result.eventID, null],
      null,
      [
        f.f.c.id,
        event.dedupe,
        "stage",
        a.staff.id,
        null,
        null,
        "quote-v3",
        null,
        null,
        null,
        "paused",
      ],
    ),
  );

  const find = p.db.findOne.bind(p.db);
  async function deniedBeforeReceipt(run: () => Promise<unknown>, status: number) {
    const before = await databaseFingerprints(db);
    let lookups = 0;
    p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
      if (args.collection === "service-quote-v3-receipts") lookups++;
      return find(args);
    }) as typeof find;
    try {
      await assert.rejects(run, { status });
      assert.equal(
        lookups,
        0,
        "native identity and current target authority must precede receipt lookup",
      );
      assert.deepEqual(await databaseFingerprints(db), before);
    } finally {
      p.db.findOne = find;
    }
  }
  await deniedBeforeReceipt(
    () =>
      quoteV3Transaction(p, (req) => readQuoteV3Receipt(p, { ...a.actor }, first.body, req), {
        readOnly: true,
      }),
    401,
  );
  await deniedBeforeReceipt(
    () => read(JSON.stringify({ ...JSON.parse(first.body), expectedActorID: a.staff.id + 1 })),
    403,
  );
  const originalTeam = relationID((await p.findByID({ collection: "staff", id: a.staff.id })).team);
  const otherTeam = await p.create({
    collection: "teams",
    data: { name: `Fictional other ${randomUUID()}` },
  });
  async function refreshActor() {
    const login = await p.login({
      collection: "staff",
      data: { email: a.staff.email, password: a.password },
    });
    a.staffHeaders = new Headers({ authorization: `JWT ${login.token}` });
    a.actor = await authenticateCrm(p, a.staffHeaders);
  }
  try {
    await p.update({
      collection: "staff",
      user: f.admin,
      id: a.staff.id,
      data: { team: otherTeam.id },
    });
    await refreshActor();
    await deniedBeforeReceipt(read, 404);
  } finally {
    await p.update({
      collection: "staff",
      user: f.admin,
      id: a.staff.id,
      data: { team: originalTeam },
    });
    await refreshActor();
  }
  stable = await databaseFingerprints(db);
  for (const mutate of [
    (r: Record<string, unknown>) => {
      r.record = { ...(r.record as object), epoch: "e".repeat(64) };
    },
    (r: Record<string, unknown>) => {
      r.record = { ...(r.record as object), inputDigest: "e".repeat(64) };
    },
    (r: Record<string, unknown>) => {
      r.record = { ...(r.record as object), resultDigest: "e".repeat(64) };
    },
    (r: Record<string, unknown>) => {
      r.record = { ...(r.record as object), principalID: a.staff.id + 1 };
    },
    (r: Record<string, unknown>) => {
      r.record = { ...(r.record as object), protocolDomain: "customer-access-v1" };
    },
    (r: Record<string, unknown>) => {
      r.operationKey = randomUUID();
    },
    (r: Record<string, unknown>) => {
      const record = r.record as Record<string, unknown>;
      record.result = { ...(record.result as object), case: f.f.c.id + 1 };
    },
    (r: Record<string, unknown>) => {
      const record = r.record as Record<string, unknown>;
      record.result = { ...(record.result as object), duplicate: true };
    },
    (r: Record<string, unknown>) => {
      r.event = first.result.eventID + 1;
    },
  ]) {
    p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
      const value = await find(args);
      if (args.collection !== "service-quote-v3-receipts" || !value) return value;
      const copy = structuredClone(value);
      mutate(copy);
      return copy;
    }) as typeof find;
    try {
      await assert.rejects(read, { status: 503 });
    } finally {
      p.db.findOne = find;
    }
  }
  for (const field of ["reason", "dedupe", "detail"] as const) {
    p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
      const value = await find(args);
      if (args.collection !== "service-events" || !value) return value;
      return {
        ...value,
        [field]:
          field === "detail"
            ? { ...Reflect.get(value, "detail"), code: "cancelled" }
            : "PRIVATE forged anchor",
      };
    }) as typeof find;
    try {
      await assert.rejects(read, { status: 503 });
    } finally {
      p.db.findOne = find;
    }
  }
  assert.deepEqual(await databaseFingerprints(db), stable);
  console.log(
    "PASS distinct HMAC domains, immutable original result, input conflict409 and independently corrupted signature/physical/event anchors503",
  );

  await businessGrant(p, f.admin, a.customer.account.id, "service-case", f.f.c.id, "view");
  const confirm = await businessGrant(
    p,
    f.admin,
    a.customer.account.id,
    "service-case",
    f.f.c.id,
    "confirm-quote",
  );
  const b = await f.transaction((req) => x.quote(req, a.staff.id));
  let customerBody = "";
  const customerResult = await quoteV3Transaction(p, async (req) => {
    const e = await x.event(b, req, 0, "confirm", "accepted", a.customer.account.id);
    await executeSQL(
      p,
      (await req.transactionID)!,
      sql`SELECT set_config('hua.quote_v3_write','on',true)`,
    );
    await p.db.updateOne({
      collection: "service-quotes",
      id: b.quote.id,
      req,
      data: {
        status: "accepted",
        confirmedBy: a.customer.account.id,
        confirmedAt: e.row.createdAt,
      },
    });
    customerBody = JSON.stringify(
      parseQuoteV3Confirm({
        action: "confirm",
        quote: b.quote.id,
        key: e.operationKey,
        expectedCustomerID: a.customer.account.id,
        expectedQuoteUpdatedAt: "2026-12-10T00:00:00.000Z",
        expectedQuoteFingerprint: b.quote.contractFingerprint,
        confirmationVersion: 2,
      }),
    );
    const result = {
      case: f.f.c.id,
      quote: b.quote.id,
      quoteRevision: b.quote.revision,
      eventID: e.row.id,
      fingerprint: b.quote.contractFingerprint,
    };
    await writeQuoteV3Receipt(p, a.principal, customerBody, result, req);
    return result;
  });
  const customerRead = () =>
    quoteV3Transaction(p, (req) => readQuoteV3Receipt(p, a.principal, customerBody, req), {
      readOnly: true,
    });
  assert.deepEqual(await customerRead(), customerResult);
  await quoteReceiptReview(f, db, a, first.body, customerBody);
  await deniedBeforeReceipt(
    () =>
      quoteV3Transaction(p, (req) => readQuoteV3Receipt(p, { ...a.principal }, customerBody, req), {
        readOnly: true,
      }),
    401,
  );
  const secret = p.secret,
    beforeRotation = await databaseFingerprints(db);
  try {
    p.secret = randomUUID();
    await assert.rejects(customerRead, { status: 503 });
  } finally {
    p.secret = secret;
  }
  assert.deepEqual(await databaseFingerprints(db), beforeRotation);
  await p.update({
    collection: "customer-grant-sources",
    id: confirm.source.id,
    context: { customerAccessWriteToken },
    data: {
      revokedAt: new Date().toISOString(),
      revokedBy: f.admin.id,
      revocationReason: "Fictional revoked after signed receipt",
    },
  });
  const afterRevoke = await databaseFingerprints(db);
  await deniedBeforeReceipt(customerRead, 404);
  assert.deepEqual(await databaseFingerprints(db), afterRevoke);

  const nativeUser = (await p.auth({ headers: a.staffHeaders })).user;
  assert.ok(nativeUser);
  await logoutOperation({
    collection: p.collections.staff,
    req: await createLocalReq({ user: nativeUser }, p),
  });
  const loggedOut = await databaseFingerprints(db);
  await deniedBeforeReceipt(read, 401);
  assert.deepEqual(await databaseFingerprints(db), loggedOut);
  const login = await p.login({
    collection: "staff",
    data: { email: a.staff.email, password: a.password },
  });
  a.actor = await authenticateCrm(p, new Headers({ authorization: `JWT ${login.token}` }));
  assert.deepEqual(
    await read(),
    first.result,
    "same current staff account may recover its original key",
  );
  console.log(
    "PASS customer internal fingerprint, rotated epoch503, revoked capability cannot replay, real staff logout and new-session recovery",
  );

  const transaction = adapter.drizzle.transaction.bind(adapter.drizzle);
  const failures: unknown[] = [];
  async function check(name: string, run: () => Promise<void>) {
    try {
      await run();
      console.log(`PASS B05b ${name}`);
    } catch (error) {
      console.error(`FAIL B05b ${name}`);
      failures.push(error);
    }
  }
  await check("returned session proof cannot rebind the transaction owner", async () => {
    const name = `Fictional immutable quote proof ${randomUUID()}`;
    await quoteV3Transaction(p, async (req) => {
      const proof = await quoteV3Session(p, req);
      Reflect.set(proof, "id", randomUUID());
      await p.create({ collection: "teams", req, data: { name } });
    });
    assert.equal(
      (await db.query("SELECT count(*)::int n FROM teams WHERE name=$1", [name])).rows[0].n,
      1,
    );
  });
  await check(
    "commit verification registration rejects copied and read-only requests",
    async () => {
      await quoteV3Transaction(p, async (req) => {
        await assert.rejects(
          () => registerQuoteV3CommitVerification(p, { ...req }, async () => undefined),
          { status: 503 },
        );
      });
      await quoteV3Transaction(
        p,
        (req) =>
          assert.rejects(() => registerQuoteV3CommitVerification(p, req, async () => undefined), {
            status: 503,
          }),
        { readOnly: true },
      );
    },
  );
  await check("known signed commit requires independent read in a new transaction", async () => {
    let committed = false;
    let writerID: unknown;
    const requests: unknown[] = [];
    adapter.drizzle.transaction = (async (fn, options) => {
      const result = await Reflect.apply(transaction, adapter.drizzle, [fn, options]);
      committed = true;
      return result;
    }) as typeof transaction;
    p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
      if (args.collection === "service-quote-v3-receipts") {
        assert.equal(committed, true, "readback must follow actual native commit");
        requests.push(await args.req?.transactionID);
      }
      return find(args);
    }) as typeof find;
    try {
      await saveStage((req) => {
        writerID = req.transactionID;
      });
      assert.equal(requests.length, 1, "known success must verify its committed receipt");
      assert.equal(typeof requests[0], "string");
      assert.notEqual(requests[0], writerID);
    } finally {
      adapter.drizzle.transaction = transaction;
      p.db.findOne = find;
    }
  });
  await check("persisted COMMIT response loss recovers original result once", async () => {
    let dropped = false;
    adapter.drizzle.transaction = (async (fn, options) => {
      const result = await Reflect.apply(transaction, adapter.drizzle, [fn, options]);
      if (!dropped) {
        dropped = true;
        throw new Error("fixture lost COMMIT response");
      }
      return result;
    }) as typeof transaction;
    let recovered: Awaited<ReturnType<typeof saveStage>>;
    try {
      recovered = await saveStage();
    } finally {
      adapter.drizzle.transaction = transaction;
    }
    assert.deepEqual(await read(recovered.body), recovered.result);
    assert.equal(
      (
        await db.query(
          "SELECT count(*)::int n FROM service_quote_v3_receipts WHERE operation_key=$1",
          [JSON.parse(recovered.body).operationKey],
        )
      ).rows[0].n,
      1,
    );
  });

  await check("unavailable independent read preserves committed result as unknown", async () => {
    let committed = false;
    adapter.drizzle.transaction = (async (fn, options) => {
      const result = await Reflect.apply(transaction, adapter.drizzle, [fn, options]);
      committed = true;
      return result;
    }) as typeof transaction;
    p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
      if (committed && args.collection === "service-quote-v3-receipts")
        throw new Error("fixture independent read unavailable");
      return find(args);
    }) as typeof find;
    const beforeUnknown = (await db.query("SELECT count(*)::int n FROM service_quote_v3_receipts"))
      .rows[0].n;
    try {
      await assert.rejects(
        saveStage,
        (e: unknown) =>
          e instanceof QuoteV3CommitUnknown && e.status === 503 && e.outcome === "unknown",
      );
    } finally {
      adapter.drizzle.transaction = transaction;
      p.db.findOne = find;
    }
    assert.equal(
      (await db.query("SELECT count(*)::int n FROM service_quote_v3_receipts")).rows[0].n,
      beforeUnknown + 1,
    );
    const latest = (
      await db.query(
        "SELECT operation_key,record FROM service_quote_v3_receipts ORDER BY id DESC LIMIT 1",
      )
    ).rows[0];
    assert.deepEqual(await read(stageBody(latest.operation_key)), latest.record.result);
  });
  await check("callback rollback after signing never performs commit verification", async () => {
    const before = await databaseFingerprints(db);
    let reads = 0;
    p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
      if (args.collection === "service-quote-v3-receipts") reads++;
      return find(args);
    }) as typeof find;
    try {
      await assert.rejects(
        () =>
          saveStage(() => {
            throw new Error("fixture signed callback rollback");
          }),
        { message: "fixture signed callback rollback" },
      );
      assert.equal(reads, 0);
      assert.deepEqual(await databaseFingerprints(db), before);
    } finally {
      p.db.findOne = find;
    }
  });
  await check("actual failed COMMIT cannot recover a rolled-back signed receipt", async () => {
    const before = await databaseFingerprints(db);
    let captured!: PayloadRequest;
    let injected = false;
    let nativeFailure: unknown;
    adapter.drizzle.transaction = (async (fn, options) => {
      try {
        return await transaction(async (tx) => {
          const execute = tx.execute.bind(tx);
          tx.execute = (async (...args: Parameters<typeof execute>) => {
            const value = await Reflect.apply(execute, tx, args);
            if (args[0] === "SET CONSTRAINTS ALL IMMEDIATE" && !injected) {
              injected = true;
              await execute("SET CONSTRAINTS ALL DEFERRED");
              const orphan = await f.reserved(captured);
              await f.save(captured, orphan);
            }
            return value;
          }) as typeof execute;
          return fn(tx as never);
        }, options);
      } catch (error) {
        const e = error as { cause?: { code?: string }; code?: string; query?: string };
        if ((e.cause?.code ?? e.code) === "23514" && e.query?.toLowerCase() === "commit")
          nativeFailure = error;
        throw error;
      }
    }) as typeof transaction;
    try {
      await assert.rejects(
        () =>
          saveStage((req) => {
            captured = req;
          }),
        (error: unknown) => error instanceof QuoteV3CommitUnknown && error.outcome === "unknown",
      );
      assert.ok(nativeFailure, "the actual PostgreSQL COMMIT must fail its deferred constraint");
      assert.deepEqual(await databaseFingerprints(db), before);
    } finally {
      adapter.drizzle.transaction = transaction;
    }
  });
  const beforeFailure = await databaseFingerprints(db);
  await assert.rejects(
    () =>
      quoteV3Transaction(p, async (req) => {
        const draft = await f.reserved(req);
        await f.save(req, draft);
      }),
    (e: unknown) => {
      const error = e as { cause?: { code?: string }; code?: string };
      return (error.cause?.code ?? error.code) === "23514";
    },
  );
  assert.deepEqual(await databaseFingerprints(db), beforeFailure);
  if (failures.length) throw new AggregateError(failures, "B05b COMMIT verification");
  console.log(
    "PASS actual persisted COMMIT response loss recovers once, failed independent read remains unknown with original key, known constraint failure rolls back",
  );
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import pg from "pg";
import { quoteCommandPreflight } from "../helpers/quote-command-preflight.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { acceptancePost, acceptanceServer } from "../helpers/customer-acceptance-server";

await quoteCommandPreflight();
const token = process.env.HUA_DELIVERY_STORAGE_RUN_ID;
assert.match(token ?? "", /^[a-f0-9]{32}$/);
assert.equal(token, process.env.HUA_CRM_RESTORE_RUN_ID);
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const path = "/api/business/delivery";
let server: Awaited<ReturnType<typeof acceptanceServer>> | undefined;
try {
  assert.equal(
    (await db.query("SELECT delivery_storage_owner($1) AS ok", [token])).rows[0].ok,
    true,
  );
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { quoteConfirmFixture } = await import("../helpers/quote-confirm-fixture");
    const { confirmQuoteV3 } = await import("../../src/server/customer/quote-v3-confirm");
    const { deliveryItemizeRaces } = await import("../helpers/delivery-itemize-races");
    await deliveryItemizeRaces(p, db);
    const fixture = await quoteConfirmFixture(p, false, "delivery");
    await confirmQuoteV3(p, fixture.principal, fixture.body);
    const { x } = fixture;
    const { f, quote } = x;
    assert.equal(quote.lines.length, 3);
    assert.equal(quote.lines[0].unit, "per-hour");
    assert.equal(quote.lines[0].quantity, 10);
    assert.equal(new Set(quote.lines.map((l) => l.responsibilitySnapshot.execution.name)).size, 3);
    await f.retirePrice(f.price);
    const parent = await p.findByID({ collection: "service-cases", id: x.saved.case, depth: 0 });
    const command = {
      protocol: "delivery-itemize-v1",
      caseID: parent.id,
      quoteID: quote.id,
      quoteRevision: quote.revision,
      contractFingerprint: quote.contractFingerprint,
      expectedActorID: f.operator.id,
      expectedCaseRevision: parent.revision,
      operationKey: randomUUID(),
    };
    const login = async (email: string) => {
      const auth = await p.login({ collection: "staff", data: { email, password: f.password } });
      return { authorization: "JWT " + auth.token };
    };
    const owner = await login(f.operator.email);
    const manager = await login(f.manager.email);
    let damaged: Awaited<ReturnType<typeof quoteConfirmFixture>>;
    const secret = p.secret;
    try {
      p.secret = randomUUID();
      damaged = await quoteConfirmFixture(p);
      await confirmQuoteV3(p, damaged.principal, damaged.body);
    } finally {
      p.secret = secret;
    }
    const damagedParent = await p.findByID({
      collection: "service-cases",
      id: damaged.x.saved.case,
      depth: 0,
    });
    const damagedAuth = await p.login({
      collection: "staff",
      data: { email: damaged.x.f.operator.email, password: damaged.x.f.password },
    });
    server = await acceptanceServer();
    await server.restart();
    const post = async (body: unknown, status = 200, auth: Record<string, string> = owner) => {
      const r = await acceptancePost(path, body, auth);
      assert.equal(r.status, status);
      assert.equal(r.headers.get("cache-control"), "no-store");
      return r.json();
    };
    const customerReplay = async () => {
      const r = await acceptancePost("/api/business/customer/quote-v3", fixture.body, {
        cookie: fixture.headers.get("cookie")!,
      });
      assert.equal(r.status, 200);
      assert.equal((await r.json()).duplicate, true);
    };
    const before = await databaseFingerprints(db);
    const dbName = (await db.query("SELECT current_database() AS name")).rows[0].name;
    assert.match(dbName, /^hua_crm_test_[a-f0-9]{32}$/);
    await db.query(`ALTER DATABASE "${dbName}" RESET hua.delivery_owner`);
    try {
      await post(command, 503);
    } finally {
      await db.query(`ALTER DATABASE "${dbName}" SET hua.delivery_owner TO '${token}'`);
    }
    await post(command, 401, {});
    await post(
      {
        ...command,
        caseID: damagedParent.id,
        expectedActorID: damaged.x.f.operator.id,
        quoteID: damaged.x.quote.id,
        quoteRevision: damaged.x.quote.revision,
        contractFingerprint: damaged.x.quote.contractFingerprint,
        expectedCaseRevision: damagedParent.revision,
      },
      503,
      { authorization: "JWT " + damagedAuth.token },
    );
    await post(command, 403, { ...owner, origin: "https://other.example.invalid" });
    await post({ ...command, lines: [] }, 400);
    await post({ ...command, caseID: f.foreignCase.c.id }, 404);
    await post({ ...command, quoteID: f.neighbor.quote.id }, 409);
    await post({ ...command, expectedActorID: f.manager.id }, 403, manager);
    await post({ ...command, expectedCaseRevision: parent.revision + 1 }, 409);
    await post({ ...command, quoteRevision: quote.revision + 1 }, 409);
    await post({ ...command, contractFingerprint: "0".repeat(64) }, 409);
    const { itemizeConfirmedQuote } = await import("../../src/server/delivery/itemize");
    const originalFind = p.db.findOne.bind(p.db);
    let changed = false;
    p.db.findOne = (async (args: Parameters<typeof originalFind>[0]) => {
      const row = await originalFind(args);
      if (
        args.collection === "service-events" &&
        row &&
        "action" in row &&
        row.action === "review"
      ) {
        changed = true;
        return { ...row, dedupe: randomUUID() };
      }
      return row;
    }) as typeof originalFind;
    try {
      await assert.rejects(itemizeConfirmedQuote(p, f.actor, command), { status: 503 });
      assert.equal(changed, true);
    } finally {
      p.db.findOne = originalFind;
    }
    assert.deepEqual(await databaseFingerprints(db), before);
    for (const table of ["delivery_items", "delivery_events"]) {
      await db.query(`CREATE FUNCTION fail_itemization() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF TG_TABLE_NAME='delivery_events' OR (SELECT count(*) FROM delivery_items WHERE batch_id=NEW.batch_id)=1 THEN
        RAISE EXCEPTION 'forced failure'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER forced_failure BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION fail_itemization()`);
      try {
        const sequence = await db.query("SELECT last_value,is_called FROM delivery_items_id_seq");
        await post(command, 503);
        const high = await db.query("SELECT last_value FROM delivery_items_id_seq");
        assert.equal(
          high.rows[0].last_value - (sequence.rows[0].is_called ? sequence.rows[0].last_value : 0),
          table === "delivery_items" ? 2 : 3,
        );
      } finally {
        await db.query(`DROP TRIGGER forced_failure ON ${table}; DROP FUNCTION fail_itemization()`);
      }
      await customerReplay();
      assert.deepEqual(await databaseFingerprints(db), before);
    }
    console.log(
      "PASS DLV01/02/10 owner, input, second item and audit rollback preserve signed customer replay",
    );
    const original = JSON.stringify(command);
    const flag = ".local/d4c-drop-response.json";
    writeFileSync(flag, JSON.stringify({ path }), { mode: 0o600 });
    await assert.rejects(() => post(original), TypeError);
    assert.equal(existsSync(flag), false);
    const pid = server.processID();
    const stored = await databaseFingerprints(db);
    await server.restart();
    assert.notEqual(server.processID(), pid);
    const result = await post(original);
    const rows = (
      await db.query(
        `SELECT b.id AS "batchID",e.id AS "eventID",i.line_id AS "lineId",i.quantity,i.unit,i.status,
      r.operation_key AS key,c.operation_key AS confirmation FROM delivery_batches b
      JOIN delivery_items i ON i.batch_id=b.id JOIN delivery_bindings d ON d.item_id=i.id AND d.line_id=i.line_id
      JOIN delivery_events e ON e.batch_id=b.id JOIN delivery_receipts r ON r.event_id=e.id
      JOIN service_quote_v3_receipts c ON c.event_id=b.confirmation_event_id WHERE b.service_case_id=$1 ORDER BY i.id`,
        [parent.id],
      )
    ).rows;
    assert.deepEqual(result, { batchID: rows[0].batchID, eventID: rows[0].eventID });
    assert.deepEqual(
      rows,
      quote.lines.map(({ lineId, quantity, unit }) => ({
        ...result,
        lineId,
        quantity,
        unit,
        status: "pending",
        key: command.operationKey,
        confirmation: fixture.body.key,
      })),
    );
    const alternate = { ...command, operationKey: randomUUID() };
    assert.deepEqual(await post(alternate), result);
    assert.deepEqual(await post(alternate), result);
    assert.equal(
      (
        await db.query(
          "SELECT event_id FROM delivery_itemize_keys WHERE staff_id=$1 AND operation_key=$2",
          [f.operator.id, alternate.operationKey],
        )
      ).rows[0].event_id,
      result.eventID,
    );
    await assert.rejects(
      db.query("DELETE FROM delivery_itemize_keys WHERE event_id=$1", [result.eventID]),
      /owned transaction/,
    );
    await post({ ...command, quoteID: quote.id + 1 }, 409);
    await post(command, 403, manager);
    await customerReplay();
    const business = stored.filter((row) => row.table !== "delivery_itemize_keys");
    assert.deepEqual(await databaseFingerprints(db, business), business);
    console.log(
      "PASS DLV01/02/06 three original lines, dropped 200, restart, original and alternate keys, no extra audit",
    );
    const { quoteV3Action } = await import("../../src/server/business/quote-v3-service");
    const { businessAction } = await import("../../src/server/business/service");
    const { businessAIAction } = await import("../../src/server/business/ai");
    const task = await p.create({
      collection: "business-ai-tasks",
      data: {
        serviceCase: parent.id,
        dedupe: randomUUID(),
        fingerprint: randomUUID(),
        status: "succeeded",
        createdBy: f.operator.id,
        result: {},
        input: {
          caseRevision: parent.revision,
          inquiryUpdatedAt: (await p.findByID({ collection: "inquiries", id: f.own.inquiry.id }))
            .updatedAt,
        },
      },
    });
    const guarded = await databaseFingerprints(db);
    for (const stage of ["quoting", "cancelled"] as const) {
      await assert.rejects(quoteV3Action(p, f.actor, await x.stage(stage)), { status: 409 });
    }
    const base = { id: parent.id, revision: parent.revision };
    for (const action of ["stage", "arrange"]) {
      await assert.rejects(
        businessAction(p, f.operator, {
          ...base,
          action,
          key: randomUUID(),
          stage: "cancelled",
          reason: "Explicit old intent",
          scheduledAt: f.at(12),
          resourceConfirmed: true,
          publicArrangement: "Explicit old arrangement",
        }),
        { status: 409 },
      );
    }
    await assert.rejects(
      businessAIAction(p, f.operator, {
        ...base,
        action: "adopt",
        task: task.id,
        key: randomUUID(),
        checked: true,
        quote: {
          title: "Legacy AI",
          scope: "Explicit",
          included: "Explicit",
          excluded: "Explicit",
          terms: "Explicit",
          currency: "CNY",
          expiresAt: f.at(48),
          lines: [{ label: "Explicit", quantity: 1, unitMinor: 10000 }],
        },
      }),
      { status: 409 },
    );
    for (const data of [
      { stage: "completed" as const },
      { acceptedQuote: null },
      { publicArrangement: "Invalid CMS edit" },
    ]) {
      await assert.rejects(
        p.update({ collection: "service-cases", id: parent.id, data }),
        (error: unknown) =>
          error instanceof Error &&
          error.cause instanceof Error &&
          Reflect.get(error.cause, "code") === "23514" &&
          error.cause.message === "Preserve delivery parent",
      );
    }
    await assert.rejects(
      db.query("UPDATE service_quotes SET status='superseded' WHERE id=$1", [quote.id]),
      { code: "23514" },
    );
    assert.deepEqual(await databaseFingerprints(db), guarded);
    console.log("PASS DLV10 stage, cancel, arrange, AI and CMS parent protection");
  } finally {
    await server?.close();
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

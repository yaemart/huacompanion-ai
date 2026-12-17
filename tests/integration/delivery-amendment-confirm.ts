import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { quoteCommandPreflight } from "../helpers/quote-command-preflight.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";

await quoteCommandPreflight();
const token = process.env.HUA_DELIVERY_STORAGE_RUN_ID;
assert.match(token ?? "", /^[a-f0-9]{32}$/);
assert.equal(token, process.env.HUA_CRM_RESTORE_RUN_ID);
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  assert.equal((await db.query("SELECT delivery_storage_owner($1) ok", [token])).rows[0].ok, true);
  assert.equal(
    (await db.query("SELECT to_regclass('delivery_amendment_actions')::text name")).rows[0].name,
    "delivery_amendment_actions",
  );
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { resourceFixture, releaseFixture, at } =
      await import("../helpers/delivery-resource-fixture");
    const { draftAmendment, readAmendment } = await import("../../src/server/delivery/amendments");
    const { submitAmendment, reviewAmendment } =
      await import("../../src/server/delivery/amendment-review");
    const { sendAmendment, withdrawAmendment, readCustomerAmendment, confirmAmendment } =
      await import("../../src/server/delivery/amendment-confirm");
    const { readCustomerDelivery } = await import("../../src/server/delivery/decisions");
    const { readCaseProgress } = await import("../../src/server/delivery/case-progress");
    const { changeDecisionGrant } = await import("../../src/server/delivery/decision-grants");
    const { registerCapacity, reserveResources, confirmArrangement, startItem } =
      await import("../../src/server/delivery/resources");
    const { recordWork } = await import("../../src/server/delivery/execution");
    await db.query(
      "CREATE TABLE fixture_delivery_clearance(id serial PRIMARY KEY,item_id integer NOT NULL,body text NOT NULL,signature text NOT NULL)",
    );
    for (const workFirst of [true, false]) {
      const x = await resourceFixture(p, db, "execution");
      const { f, manager, principal, source } = x;
      const { caseID } = source;
      const customerID = x.customer.account.id;
      const progress = () => readCaseProgress(p, manager, caseID);
      const initial = await progress();
      const [, old] = initial.items;
      const common = {
        protocol: "delivery-amendment-v1",
        ...source,
        previousFingerprint: source.contractFingerprint,
        expectedActorID: f.operator.id,
      };
      const line = structuredClone(x.body.quote.lines[1]);
      line.serviceWindow.startsAt = f.at(3);
      line.clientLineKey = randomUUID();
      const draft = () =>
        draftAmendment(p, f.actor, {
          ...common,
          operationKey: randomUUID(),
          action: "draft",
          reason: "PRIVATE change",
          quote: { ...x.body.quote, lines: [line] },
          mapping: initial.items.map((i) => ({
            itemID: i.itemID,
            lineId: i.lineId,
            expectedItemRevision: 1,
            expectedDecisionRevision: 0,
            ...(i.itemID === old.itemID
              ? { action: "replace", clientLineKey: line.clientLineKey }
              : { action: "keep" }),
          })),
        });
      const a = await draft();
      const spare = await draft();
      const prepare = async (d: typeof a, previousFingerprint = common.previousFingerprint) => {
        const target = {
          ...common,
          previousFingerprint,
          amendmentID: d.amendmentID,
          fingerprint: d.fingerprint,
        };
        await submitAmendment(p, f.actor, {
          ...target,
          action: "submit",
          operationKey: randomUUID(),
          expectedRevision: 1,
        });
        const info = await readAmendment(p, manager, caseID, d.amendmentID);
        await reviewAmendment(p, manager, {
          ...target,
          action: "review",
          operationKey: randomUUID(),
          expectedRevision: 2,
          expectedActorID: f.manager.id,
          decision: "approved",
          selfReview: false,
          reason: "PRIVATE reviewed",
          confirmations: info.review!.required,
        });
        return { ...target, action: "send", operationKey: randomUUID(), expectedRevision: 3 };
      };
      const sent = await prepare(a);
      const read = () => readCustomerAmendment(p, principal, caseID, a.amendmentID);
      await assert.rejects(read(), { status: 404 });
      const result = await sendAmendment(p, f.actor, sent);
      assert.equal(result.status, "sent");
      assert.deepEqual(await sendAmendment(p, f.actor, sent), result);
      await assert.rejects(sendAmendment(p, f.actor, { ...sent, operationKey: randomUUID() }), {
        status: 409,
      });
      const pending = await readCustomerDelivery(p, principal, caseID);
      assert.deepEqual(pending.items[1].options, []);
      assert.equal(pending.items[1].status, "paused");
      const { readArrangement } = await import("../../src/server/delivery/resources");
      assert.equal((await readArrangement(p, manager, caseID, old.itemID)).status, "paused");
      const body = async () => ({
        ...(await read()).target,
        action: "confirm",
        explicit: true,
        operationKey: randomUUID(),
      });
      await assert.rejects(confirmAmendment(p, principal, await body()), { status: 403 });
      await changeDecisionGrant(p, manager, {
        protocol: "delivery-decision-grant-v1",
        action: "grant",
        caseID,
        customerID,
        expectedActorID: f.manager.id,
        operationKey: randomUUID(),
        expectedRevision: 0,
        expectedViewRevision: 1,
        basis: "self",
        evidence: "PRIVATE verified",
        validUntil: f.at(24),
      });
      const offer = await read();
      assert.doesNotMatch(
        JSON.stringify(offer),
        /PRIVATE|basisRef|signature|cost|grantID|sessionID|termsSource/i,
      );
      const cmd = await body();
      assert.deepEqual(cmd.dispositions, [
        { itemID: old.itemID, acceptCompleted: 0, cancelRemaining: 120 },
      ]);
      await assert.rejects(confirmAmendment(p, { ...principal }, cmd), { status: 401 });
      await assert.rejects(confirmAmendment(p, principal, { ...cmd, explicit: false }), {
        status: 400,
      });
      await assert.rejects(confirmAmendment(p, principal, { ...cmd, dispositions: [] }), {
        status: 409,
      });
      await assert.rejects(
        confirmAmendment(p, principal, { ...cmd, fingerprint: "0".repeat(64) }),
        { status: 409 },
      );
      console.log(
        "PASS sent only, current grants, affected-only pause, explicit dispositions, native session and safe projection",
      );
      await registerCapacity(p, manager, x.capacity());
      const start = Math.max(x.windowStart, Date.now() + 4000);
      await reserveResources(p, manager, x.reserve(start, start + 3600000));
      await releaseFixture(p, db, x, "verified", f.at(26));
      await confirmArrangement(p, manager, x.confirm(2));
      await db.query(
        "SELECT pg_sleep(GREATEST(0,extract(epoch FROM $1::timestamptz-clock_timestamp())+0.05))",
        [at(start)],
      );
      await startItem(p, f.actor, x.command(3, f.operator));
      const execute = () =>
        recordWork(p, f.actor, {
          ...x.command(4, f.operator),
          protocol: "delivery-execution-v1",
          amount: 1,
          unit: "action",
          complete: false,
          performedAt: at(Date.now()),
          actionTaken: "PRIVATE action",
          evidence: "PRIVATE proof",
          summary: "Completed one",
          goal: "achieved",
        });
      const confirm = () => confirmAmendment(p, principal, cmd);
      const before = (await databaseFingerprints(db)).filter((r) =>
        /^(service_|fixture_|payment|refund|ledger)/.test(r.table),
      );
      await db.query(`CREATE FUNCTION fail_activation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced activation failure'; END $$;
        CREATE TRIGGER fail_activation AFTER INSERT ON delivery_items FOR EACH ROW EXECUTE FUNCTION fail_activation()`);
      await assert.rejects(confirm());
      await db.query(
        "DROP TRIGGER fail_activation ON delivery_items; DROP FUNCTION fail_activation()",
      );
      assert.equal((await progress()).items.length, 3);
      assert.equal((await read()).status, "sent");
      const { observeLifecycleRace } = await import("../helpers/quote-lifecycle-race-fixture");
      const find = p.db.find.bind(p.db);
      const results = await observeLifecycleRace(
        p,
        726271,
        (stop) => {
          let held = false;
          p.db.find = (async (args: Parameters<typeof find>[0]) => {
            const rows = await find(args);
            if (
              !held &&
              args.collection === "service-quote-v3-receipts" &&
              args.req?.transactionID
            ) {
              held = true;
              await stop(args.req);
            }
            return rows;
          }) as typeof find;
          return () => {
            p.db.find = find;
          };
        },
        workFirst ? execute : confirm,
        workFirst ? confirm : execute,
      );
      for (const result of results) if ("error" in result) throw result.error;
      const receipt = await confirm();
      assert.deepEqual(results[workFirst ? 1 : 0], { value: receipt });
      assert.equal(receipt.status, "confirmed");
      const final = await progress();
      assert.equal(final.effectiveFingerprint, a.fingerprint);
      assert.equal(final.items.length, 4);
      assert.equal(final.items[0].done, 1);
      assert.equal(final.items[1].status, "cancelled");
      assert.equal((await readArrangement(p, manager, caseID, old.itemID)).status, "cancelled");
      assert.equal(final.items[3].status, "pending");
      assert.equal(final.items[3].lineId, offer.lines[1].next!.lineId);
      assert.deepEqual(await databaseFingerprints(db, before), before);
      const stable = await databaseFingerprints(db);
      assert.deepEqual(await confirm(), receipt);
      await assert.rejects(confirmAmendment(p, principal, { ...cmd, operationKey: randomUUID() }), {
        status: 409,
      });
      await assert.rejects(
        withdrawAmendment(p, f.actor, {
          ...sent,
          action: "withdraw",
          expectedRevision: 4,
          operationKey: randomUUID(),
          reason: "Late",
        }),
        { status: 409 },
      );
      await assert.rejects(prepare(spare), { status: 409 });
      assert.deepEqual(await databaseFingerprints(db, stable), stable);
      console.log(
        "PASS atomic rollback, sibling work retained, original sale unchanged, exact receipt, stale second proposal",
        workFirst,
      );
      if (workFirst) {
        const { amendmentContinuation } =
          await import("../helpers/delivery-amendment-continuation");
        await amendmentContinuation(p, db, x, a.fingerprint, prepare);
        assert.deepEqual(await confirm(), receipt);
      } else {
        const { reviewBoundaries } = await import("../helpers/delivery-amendment-boundaries");
        await reviewBoundaries(p, db, x, a.fingerprint);
      }
    }
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

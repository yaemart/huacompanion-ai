import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import type { MigrateDownArgs } from "@payloadcms/db-postgres";
import { quoteCommandPreflight } from "../helpers/quote-command-preflight.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";

await quoteCommandPreflight();
const token = process.env.HUA_DELIVERY_STORAGE_RUN_ID;
assert.match(token ?? "", /^[a-f0-9]{32}$/);
assert.equal(token, process.env.HUA_CRM_RESTORE_RUN_ID);
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  assert.equal(
    (await db.query("SELECT delivery_storage_owner($1) AS ok", [token])).rows[0].ok,
    true,
  );
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { resourceFixture, releaseFixture, at } =
      await import("../helpers/delivery-resource-fixture");
    const { reserveResources, registerCapacity, confirmArrangement, startItem, readArrangement } =
      await import("../../src/server/delivery/resources");
    const x = await resourceFixture(p, db, "execution");
    const { f, manager, source } = x;
    const owner = f.actor;
    const items = await db.query("SELECT id,line_id FROM delivery_items WHERE service_case_id=$1", [
      source.caseID,
    ]);
    assert.equal(items.rowCount, 3);
    const targets = x.lines.map((line) => ({
      ...x,
      lineId: line.lineId,
      itemID: Number(items.rows.find((row) => row.line_id === line.lineId).id),
    }));
    const [material, translation, car] = targets;
    const item = (y: typeof x) => ({ itemID: y.itemID, lineId: y.lineId });
    const cmd = (y: typeof x, revision: number) => ({
      ...x.command(revision, f.operator),
      ...item(y),
      protocol: "delivery-execution-v1",
    });
    const before = async () =>
      (await databaseFingerprints(db)).filter((r) => r.table.startsWith("delivery_"));
    const denied = async (run: () => Promise<unknown>, status = 409) => {
      const snap = await before();
      await assert.rejects(run, { status });
      assert.deepEqual(await databaseFingerprints(db, snap), snap);
    };
    assert.equal(
      (await db.query("SELECT to_regclass('delivery_closures')::text AS name")).rows[0].name,
      "delivery_closures",
    );
    const { recordWork, pauseItem, resumeItem } =
      await import("../../src/server/delivery/execution");
    const { readCaseProgress, closeCase, settleItems, decisionStatus } =
      await import("../../src/server/delivery/case-progress");
    const progress = () => readCaseProgress(p, owner, source.caseID);
    assert.equal((await progress()).stage, "accepted");
    await assert.rejects(readCaseProgress(p, f.actors.get(f.foreignManager.id)!, source.caseID), {
      status: 404,
    });
    await db.query(
      "CREATE TABLE fixture_delivery_clearance(id serial PRIMARY KEY,item_id integer NOT NULL,body text NOT NULL,signature text NOT NULL)",
    );
    const late = await resourceFixture(p, db);
    const historic = await resourceFixture(p, db, "historical");
    const start = Math.max(Date.now() + 10000, x.windowStart);
    const wait = async (t: number) =>
      db.query(
        "SELECT pg_sleep(GREATEST(0,extract(epoch FROM $1::timestamptz-clock_timestamp())+0.05))",
        [at(t)],
      );
    for (const [i, y] of targets.entries()) {
      const staff = [f.operator, f.other, f.admin][i];
      await registerCapacity(p, manager, { ...x.capacity(), subjectID: staff.id });
      await reserveResources(p, manager, { ...x.reserve(start, start + 3600000), ...item(y) });
      await releaseFixture(p, db, y, "verified", f.at(26));
      await confirmArrangement(p, manager, { ...x.confirm(2), ...item(y), executor: staff.name });
    }
    assert.equal((await progress()).stage, "scheduled");
    const work = (y: typeof x, revision: number, amount: number, complete: boolean) => ({
      ...cmd(y, revision),
      amount,
      complete,
      unit: y === translation ? "minute" : "action",
      performedAt: at(Date.now()),
      actionTaken: "PRIVATE_ACT",
      evidence: "PRIVATE_EVIDENCE",
      summary: "已核对材料",
      goal: "not-achieved",
    });
    await denied(() => recordWork(p, owner, work(material, 3, 1, false)));
    await wait(start);
    for (const y of targets) await startItem(p, owner, { ...x.command(3, f.operator), ...item(y) });
    const first = work(material, 4, 1, false);
    await denied(() => recordWork(p, manager, { ...first, expectedActorID: f.manager.id }), 403);
    for (const bad of [
      { amount: 0 },
      { amount: 1.5 },
      { evidence: " " },
      { accepted: true },
      { summary: "" },
      { goal: "done" },
    ])
      await denied(() => recordWork(p, owner, { ...first, ...bad }), 400);
    for (const bad of [
      { amount: 3 },
      { unit: "minute" },
      { complete: true },
      { performedAt: f.at(1) },
      { performedAt: f.at(-1) },
    ])
      await denied(() => recordWork(p, owner, { ...first, ...bad }));
    await db.query(`CREATE FUNCTION stop_work() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced audit'; END $$;
CREATE TRIGGER stop_work BEFORE INSERT ON delivery_resource_events FOR EACH ROW EXECUTE FUNCTION stop_work()`);
    const pristine = await before();
    await assert.rejects(recordWork(p, owner, first));
    assert.deepEqual(await databaseFingerprints(db, pristine), pristine);
    await db.query("DROP TRIGGER stop_work ON delivery_resource_events");
    const response = await recordWork(p, owner, first);
    assert.equal(response.revision, 5);
    const second = work(material, 5, 1, true);
    await denied(() => recordWork(p, owner, { ...second, amount: 2 }));
    const two = await Promise.all([recordWork(p, owner, second), recordWork(p, owner, second)]);
    assert.deepEqual(two[0], two[1]);
    assert.equal(two[0].status, "delivered");
    assert.deepEqual(await recordWork(p, owner, first), response);
    await denied(() => recordWork(p, owner, { ...first, summary: "changed" }));
    await denied(() => recordWork(p, owner, work(material, 6, 1, false)));
    console.log(
      "PASS DLV04/10 exact quantities, goal independent, atomic audit, replay and concurrent completion",
    );
    await recordWork(p, owner, work(translation, 4, 37, false));
    await denied(() => recordWork(p, owner, work(translation, 5, 84, true)));
    const pause = { ...cmd(translation, 5), reason: "PRIVATE_CANCEL" };
    const { observeLifecycleRace } = await import("../helpers/quote-lifecycle-race-fixture");
    const race = async (first: () => Promise<unknown>, second: () => Promise<unknown>) => {
      const find = p.db.find.bind(p.db);
      let held = false;
      const [winner, loser] = await observeLifecycleRace(
        p,
        726271,
        (stop) => {
          p.db.find = (async (args: Parameters<typeof find>[0]) => {
            const result = await find(args);
            if (
              !held &&
              args.collection === "service-quote-v3-receipts" &&
              args.req?.transactionID
            ) {
              held = true;
              await stop(args.req);
            }
            return result;
          }) as typeof find;
          return () => {
            p.db.find = find;
          };
        },
        first,
        second,
      );
      if ("error" in winner) throw winner.error;
      assert.ok("error" in loser);
      assert.equal((loser.error as { status: number }).status, 409);
    };
    await race(
      () => pauseItem(p, owner, pause),
      () => recordWork(p, owner, work(translation, 5, 1, false)),
    );
    await denied(() => recordWork(p, owner, work(translation, 6, 1, false)));
    await race(
      () => recordWork(p, owner, work(car, 4, 1, false)),
      () => pauseItem(p, owner, { ...cmd(car, 4), reason: "concurrent" }),
    );
    console.log("PASS PG waiter and blocker observed in both orders of competing work and pause");
    const snapshot = await progress();
    assert.equal(snapshot.stage, "in-service");
    assert.doesNotMatch(
      JSON.stringify(snapshot),
      /PRIVATE|QUALIFICATION|signature|roster|basisRef/,
    );
    const get = (y: typeof x) => snapshot.items.find((i) => i.itemID === y.itemID)!;
    assert.equal(get(material).status, "delivered");
    assert.equal(get(material).reports.length, 2);
    assert.equal(get(material).reports[1].goal, "not-achieved");
    assert.equal(get(translation).status, "paused");
    assert.equal(get(translation).done, 37);
    assert.equal(get(translation).remaining, 83);
    assert.equal(get(car).status, "in-progress");
    assert.equal(get(car).done, 1);
    const usage = async () =>
      (
        await db.query(
          "SELECT ends_at FROM delivery_resource_usage WHERE item_id=$1 ORDER BY reservation_id",
          [translation.itemID],
        )
      ).rows[0].ends_at;
    const end = await usage();
    assert.ok(end.getTime() >= start && end.getTime() <= Date.now() + 100);
    const close = {
      ...source,
      protocol: "delivery-close-v1",
      expectedActorID: f.manager.id,
      operationKey: randomUUID(),
      progressDigest: snapshot.progressDigest,
      aftercare: "PRIVATE_HELP",
    };
    await denied(() => closeCase(p, manager, close));
    await denied(() => closeCase(p, owner, { ...close, expectedActorID: f.operator.id }), 403);
    await denied(() => closeCase(p, manager, { ...close, accepted: true }), 400);
    await denied(() => closeCase(p, manager, { ...close, aftercare: " " }), 400);
    await denied(() => closeCase(p, manager, { ...close, decisions: [] }), 400);
    assert.equal((await db.query("SELECT * FROM delivery_closures")).rowCount, 0);
    console.log(
      "PASS DLV04 scoped mixed case, private evidence excluded, no staff substitutes for customer",
    );
    const accepted = {
      ...get(material),
      decision: { kind: "accept" as const, revision: 6, accepted: 2, cancelled: 0 },
    };
    const partial = {
      ...get(translation),
      decision: {
        kind: "cancel" as const,
        revision: 6,
        accepted: 37,
        cancelled: 83,
        reason: "change",
        contact: "aftercare",
      },
    };
    assert.equal(decisionStatus(accepted), "accepted");
    assert.equal(decisionStatus(partial), "cancelled");
    assert.equal(
      decisionStatus({ ...accepted, decision: { ...accepted.decision, kind: "dispute" } }),
      "disputed",
    );
    assert.equal(settleItems([accepted, partial], "care"), "completed");
    assert.equal(settleItems([accepted], ""), null);
    assert.equal(settleItems([get(material)], "care"), null);
    for (const bad of [
      { kind: "dispute" as const },
      { accepted: 36 },
      { cancelled: 84 },
      { revision: 5 },
      { contact: " " },
      { reason: "" },
    ])
      assert.equal(
        settleItems([accepted, { ...partial, decision: { ...partial.decision, ...bad } }], "care"),
        null,
      );
    assert.equal(
      settleItems(
        [
          {
            ...partial,
            done: 0,
            remaining: 120,
            decision: { ...partial.decision, accepted: 0, cancelled: 120 },
          },
        ],
        "care",
      ),
      "cancelled",
    );
    console.log(
      "PASS controlled decision facts: dispute, quantity reconciliation, whole cancellation and aftercare",
    );
    const { changeDecisionGrant } = await import("../../src/server/delivery/decision-grants");
    const { readCustomerDelivery, decideDelivery } =
      await import("../../src/server/delivery/decisions");
    await changeDecisionGrant(p, manager, {
      protocol: "delivery-decision-grant-v1",
      action: "grant",
      expectedActorID: f.manager.id,
      operationKey: randomUUID(),
      caseID: source.caseID,
      customerID: x.customer.account.id,
      expectedRevision: 0,
      expectedViewRevision: 1,
      basis: "representative",
      evidence: "PRIVATE verified representative",
      validUntil: f.at(24),
    });
    const customerView = () => readCustomerDelivery(p, x.principal, source.caseID);
    const translator = async () =>
      (await customerView()).items.find((i) => i.target.itemID === translation.itemID)!;
    const translateDecision = async (choice: string) => ({
      ...(await translator()).target,
      protocol: "delivery-decision-v1",
      operationKey: randomUUID(),
      choice,
      explicit: true,
      reason: "PRIVATE customer follow-up",
    });
    const objection = await translateDecision("dispute");
    assert.equal((await decideDelivery(p, x.principal, objection)).status, "disputed");
    await denied(() => resumeItem(p, owner, cmd(translation, 6)));
    const reconsider = await translator();
    assert.deepEqual(reconsider.options.sort(), ["cancel", "continue"]);
    const keep = await translateDecision("continue");
    assert.equal((await decideDelivery(p, x.principal, keep)).status, "paused");
    assert.equal((await translator()).status, "paused");
    await denied(() => decideDelivery(p, x.principal, { ...keep, operationKey: randomUUID() }));
    await denied(() => closeCase(p, manager, close));
    await resumeItem(p, owner, cmd(translation, 6));
    assert.deepEqual(await usage(), end);
    const read = () => readArrangement(p, owner, source.caseID, translation.itemID);
    assert.equal((await read()).status, "pending");
    const startAgain = (revision: number) =>
      startItem(p, owner, { ...x.command(revision, f.operator), ...item(translation) });
    await denied(() => startAgain(7));
    const next = Date.now() + 4500;
    await releaseFixture(p, db, translation, "revoked", f.at(26));
    await reserveResources(p, manager, {
      ...x.reserve(next, next + 3600000, 7),
      ...item(translation),
    });
    await confirmArrangement(p, manager, {
      ...x.confirm(8),
      ...item(translation),
      executor: f.other.name,
    });
    await wait(next);
    await denied(() => startAgain(9));
    await releaseFixture(p, db, translation, "verified", f.at(26));
    await startAgain(9);
    await recordWork(p, owner, work(translation, 10, 83, true));
    const final = (await progress()).items.find((i) => i.itemID === translation.itemID)!;
    assert.equal(final.done, 120);
    assert.equal((await translator()).status, "delivered");
    assert.equal((await decideDelivery(p, x.principal, keep)).status, "paused");
    assert.equal(final.status, "delivered");
    assert.equal(final.reports.length, 2);
    await denied(() => closeCase(p, manager, close));
    await assert.rejects(
      db.query("UPDATE service_cases SET stage='completed' WHERE id=$1", [source.caseID]),
      /Preserve delivery parent/,
    );
    console.log(
      "PASS DLV05 replan preserves elapsed usage, requires fresh capacity, qualification and payment before further work",
    );
    const historical = await readCaseProgress(p, historic.f.actor, historic.source.caseID);
    const t = Math.max(late.windowStart, Date.now() + 5500);
    const stop = t + 3000;
    await registerCapacity(p, late.manager, late.capacity());
    await reserveResources(p, late.manager, late.reserve(t, stop));
    await releaseFixture(p, db, late, "verified", late.f.at(26));
    await confirmArrangement(p, late.manager, late.confirm(2));
    await wait(t);
    await startItem(p, late.f.actor, late.command(3, late.f.operator));
    const report = {
      ...work(late, 4, 1, false),
      ...late.command(4, late.f.operator),
      protocol: "delivery-execution-v1",
    };
    const submit = (performedAt: string) => recordWork(p, late.f.actor, { ...report, performedAt });
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(726271)");
    const queued = submit(report.performedAt).then(
      (r) => r.status,
      (e: unknown) => (e as { status: number }).status,
    );
    try {
      let blocked = false;
      while (Date.now() < stop) {
        const count = await db.query(
          "SELECT 1 FROM pg_locks WHERE NOT granted AND objid=726271 AND pg_backend_pid()=ANY(pg_blocking_pids(pid))",
        );
        if (count.rowCount) {
          blocked = true;
          break;
        }
      }
      assert.ok(blocked);
      await wait(stop);
    } finally {
      await db.query("ROLLBACK");
    }
    const outcome = await queued;
    const expired = await readArrangement(p, late.f.actor, late.source.caseID, late.itemID);
    assert.equal(expired.status, "paused");
    assert.deepEqual(
      {
        outcome,
        stage: historical.stage,
        readOnly: historical.readOnly,
        pause: get(translation).pauseAction,
        expired: expired.pauseAction,
      },
      {
        outcome: "in-progress",
        stage: "completed",
        readOnly: true,
        pause: "resume",
        expired: "record-pause",
      },
    );
    const expiredView = await readCustomerDelivery(p, late.principal, late.source.caseID);
    assert.equal(expiredView.items[0].status, "paused");
    const remainder = {
      ...report,
      expectedItemRevision: 5,
      operationKey: randomUUID(),
      complete: true,
    };
    await denied(() => recordWork(p, late.f.actor, { ...remainder, performedAt: at(stop) }));
    const completed = await recordWork(p, late.f.actor, {
      ...remainder,
      performedAt: at(stop - 1),
    });
    assert.equal(completed.status, "delivered");
    console.log(
      "PASS locked submission across booking end, protected historical case stage and distinct pause actions",
    );
    await pauseItem(p, owner, { ...cmd(car, 5), reason: "PRIVATE unavailable" });
    const view = await customerView();
    assert.doesNotMatch(JSON.stringify(view), /PRIVATE|evidence|contact|signature|reason|cost/i);
    const choice = (y: typeof x, action: string, current = view) => ({
      ...current.items.find((i) => i.target.itemID === y.itemID)!.target,
      protocol: "delivery-decision-v1",
      operationKey: randomUUID(),
      choice: action,
      explicit: true,
      ...(action === "accept" ? {} : { reason: "PRIVATE customer explanation" }),
    });
    const submitDecision = (input: unknown) => decideDelivery(p, x.principal, input);
    await denied(() => submitDecision(choice(car, "accept")));
    const dispute = choice(material, "dispute");
    assert.equal((await submitDecision(dispute)).status, "disputed");
    await denied(() => submitDecision(choice(material, "accept")));
    const cancellation = choice(car, "cancel");
    await denied(() => submitDecision(cancellation), 400);
    await denied(() =>
      submitDecision({ ...choice(material, "cancel"), acceptCompleted: 2, cancelRemaining: 1 }),
    );
    await denied(() => submitDecision({ ...cancellation, acceptCompleted: 0, cancelRemaining: 2 }));
    assert.equal(
      (await submitDecision({ ...cancellation, acceptCompleted: 1, cancelRemaining: 1 })).status,
      "cancelled",
    );
    await denied(() => resumeItem(p, owner, cmd(car, 6)));
    const acceptance = choice(translation, "accept");
    const pair = await Promise.all([submitDecision(acceptance), submitDecision(acceptance)]);
    assert.deepEqual(pair[0], pair[1]);
    assert.equal(pair[0].status, "accepted");
    await denied(() => submitDecision(choice(translation, "accept")));
    const conflicted = await progress();
    assert.equal(conflicted.items.find((i) => i.itemID === material.itemID)!.status, "disputed");
    assert.doesNotMatch(JSON.stringify(conflicted), /PRIVATE/);
    await denied(() =>
      closeCase(p, manager, { ...close, progressDigest: conflicted.progressDigest }),
    );
    const resolved = await submitDecision(choice(material, "accept", await customerView()));
    assert.equal(resolved.revision, 2);
    assert.equal((await submitDecision(dispute)).status, "disputed");
    const settled = await progress();
    const cancelled = settled.items.find((i) => i.itemID === car.itemID)!;
    assert.deepEqual([cancelled.status, cancelled.done, cancelled.remaining], ["cancelled", 1, 1]);
    assert.equal(cancelled.pauseAction, undefined);
    const finish = { ...close, progressDigest: settled.progressDigest };
    assert.equal((await closeCase(p, manager, finish)).stage, "completed");
    assert.equal((await closeCase(p, manager, finish)).stage, "completed");
    assert.equal((await progress()).stage, "completed");
    assert.equal((await customerView()).canDecide, false);
    const { confirmQuoteV3 } = await import("../../src/server/customer/quote-v3-confirm");
    assert.equal((await confirmQuoteV3(p, x.principal, x.confirmation)).duplicate, true);
    assert.equal((await db.query("SELECT * FROM delivery_decisions")).rowCount, 6);
    assert.equal((await db.query("SELECT * FROM delivery_decision_events")).rowCount, 6);
    console.log(
      "PASS native dispute blocks closure, re-acceptance, concurrent acceptance, partial cancellation and mixed closure",
    );
    const { down } = await import("../../src/migrations/20261217_060000_delivery_execution");
    await db.query("BEGIN");
    try {
      await assert.rejects(
        down({ db: { execute: (q: string) => db.query(q) } } as unknown as MigrateDownArgs),
        /Preserve delivery history/,
      );
    } finally {
      await db.query("ROLLBACK");
    }
    await assert.rejects(db.query("TRUNCATE delivery_closures"), /owned transaction/);
    await db.query("ALTER TABLE delivery_resource_events DISABLE TRIGGER delivery_write");
    try {
      const changed = await db.query(
        "UPDATE delivery_resource_events SET result='{}' WHERE operation_key=$1",
        [first.operationKey],
      );
      assert.equal(changed.rowCount, 1);
    } finally {
      await db.query("ALTER TABLE delivery_resource_events ENABLE TRIGGER delivery_write");
    }
    await assert.rejects(progress(), { status: 503 });
    await assert.rejects(recordWork(p, owner, first), { status: 503 });
    console.log(
      "PASS nonempty rollback refused, old signed report corruption blocks progress and replay",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

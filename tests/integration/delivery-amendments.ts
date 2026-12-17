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
  assert.equal((await db.query("SELECT delivery_storage_owner($1) ok", [token])).rows[0].ok, true);
  assert.equal(
    (await db.query("SELECT to_regclass('delivery_amendment_events')::text name")).rows[0].name,
    "delivery_amendment_events",
  );
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { resourceFixture, releaseFixture, at } =
      await import("../helpers/delivery-resource-fixture");
    const { registerCapacity, reserveResources, confirmArrangement, startItem } =
      await import("../../src/server/delivery/resources");
    const { recordWork, pauseItem } = await import("../../src/server/delivery/execution");
    const { draftAmendment, readAmendment } = await import("../../src/server/delivery/amendments");
    const { submitAmendment, reviewAmendment } =
      await import("../../src/server/delivery/amendment-review");
    const x = await resourceFixture(p, db, "amendment");
    const { f, manager, source } = x;
    await db.query(
      "CREATE TABLE fixture_delivery_clearance(id serial PRIMARY KEY,item_id integer NOT NULL,body text NOT NULL,signature text NOT NULL)",
    );
    async function partial(x: Awaited<ReturnType<typeof resourceFixture>>, amount: number) {
      const { f, manager } = x;
      await registerCapacity(p, manager, x.capacity());
      const start = Math.max(x.windowStart, Date.now() + 4500);
      await reserveResources(p, manager, x.reserve(start, start + 3600000));
      await releaseFixture(p, db, x, "verified", f.at(26));
      await confirmArrangement(p, manager, x.confirm(2));
      await db.query(
        "SELECT pg_sleep(GREATEST(0,extract(epoch FROM $1::timestamptz-clock_timestamp())+0.05))",
        [at(start)],
      );
      await startItem(p, f.actor, x.command(3, f.operator));
      const work = (revision: number) => ({
        ...x.command(revision, f.operator),
        protocol: "delivery-execution-v1",
      });
      await recordWork(p, f.actor, {
        ...work(4),
        amount,
        unit: "minute",
        complete: false,
        performedAt: at(Date.now()),
        actionTaken: "PRIVATE action",
        evidence: "PRIVATE evidence",
        summary: "已完成部分翻译",
        goal: "not-achieved",
      });
      await pauseItem(p, f.actor, { ...work(5), reason: "PRIVATE stopped" });
    }
    await partial(x, 180);
    const old = x.body.quote.lines[0];
    await f.retirePrice({ id: old.priceID, revision: 3 });
    const price = await f.createPrice({ unit: "per-hour", baseMinor: 12000 });
    const replacement = structuredClone(old);
    replacement.priceID = price.id;
    replacement.quantity = 7;
    replacement.capabilityID = f.alternative.id;
    replacement.responsibility.execution.id = f.other.id;
    replacement.clientLineKey = randomUUID();
    replacement.serviceWindow.startsAt = f.at(3);
    const common = {
      protocol: "delivery-amendment-v1",
      ...source,
      previousFingerprint: source.contractFingerprint,
    };
    const original = {
      itemID: x.itemID,
      lineId: x.lineId,
      expectedItemRevision: 6,
      expectedDecisionRevision: 0,
    };
    const replace = { ...original, action: "replace", clientLineKey: replacement.clientLineKey };
    const draft = () => ({
      ...common,
      action: "draft",
      operationKey: randomUUID(),
      expectedActorID: f.operator.id,
      reason: "PRIVATE replacement",
      mapping: [replace],
      quote: { ...x.body.quote, lines: [replacement] },
    });
    const create = (input: unknown) => draftAmendment(p, f.actor, input);
    const protectedRows = (await databaseFingerprints(db)).filter(
      (r) =>
        !r.table.startsWith("delivery_amendment") &&
        /^(service_|delivery_|fixture_|payment|refund|ledger)/.test(r.table),
    );
    const input = draft();
    for (const bad of [
      { previousFingerprint: "a".repeat(64) },
      { mapping: [{ ...replace, lineId: randomUUID() }] },
      { mapping: [{ ...replace, expectedItemRevision: 5 }] },
      { quote: { ...input.quote, lines: [{ ...replacement, quantity: 8 }] } },
    ])
      await assert.rejects(create({ ...draft(), ...bad }), { status: 409 });
    await assert.rejects(create({ ...draft(), totalMinor: 1 }), { status: 400 });
    const a = await create(input);
    assert.deepEqual(await create(input), a);
    await assert.rejects(create({ ...input, reason: "different" }), { status: 409 });
    const read = (id: number) => readAmendment(p, f.actor, source.caseID, id);
    const preview = await read(a.amendmentID);
    assert.deepEqual(
      [
        preview.previousTotalMinor,
        preview.lines[0].retainedMinor,
        preview.lines[0].cancelledMinor,
        preview.lines[0].newMinor,
        preview.totalMinor,
        preview.deltaMinor,
      ],
      [100000, 30000, 70000, 84000, 114000, 14000],
    );
    assert.doesNotMatch(
      JSON.stringify(preview),
      /PRIVATE|evidence|signature|cost|basisRef|capabilityID/i,
    );
    console.log(
      "PASS retired original price, three hours retained, seven repriced, exact delta, no private evidence",
    );
    const b = await create(draft());
    const submit = (v: typeof a) => ({
      ...common,
      action: "submit",
      expectedActorID: f.operator.id,
      operationKey: randomUUID(),
      amendmentID: v.amendmentID,
      expectedRevision: v.revision,
      fingerprint: v.fingerprint,
    });
    const { quoteV3Action } = await import("../../src/server/business/quote-v3-service");
    await assert.rejects(
      quoteV3Action(p, f.actor, {
        protocol: "quote-v3",
        action: "send",
        expectedActorID: f.operator.id,
        caseID: source.caseID,
        expectedCaseRevision: source.expectedCaseRevision,
        quote: source.quoteID,
        expectedQuoteUpdatedAt: (
          await db.query("SELECT updated_at FROM service_quotes WHERE id=$1", [source.quoteID])
        ).rows[0].updated_at.toISOString(),
        operationKey: randomUUID(),
      }),
      { status: 409 },
    );
    await assert.rejects(
      readAmendment(p, f.actors.get(f.foreignManager.id)!, source.caseID, a.amendmentID),
      { status: 404 },
    );
    const add = { ...replacement, clientLineKey: randomUUID(), quantity: 1 };
    const extra = { action: "add", clientLineKey: add.clientLineKey };
    const added = {
      ...draft(),
      mapping: [replace, extra],
      quote: { ...input.quote, lines: [add, replacement] },
    };
    const pair = await read((await create(added)).amendmentID);
    assert.deepEqual(
      pair.lines.map((l) => l.next?.quantity),
      [7, 1],
    );
    assert.equal(pair.lines[0].next?.label, pair.lines[1].next?.label);
    assert.notEqual(pair.lines[0].next?.lineId, pair.lines[1].next?.lineId);
    for (const mapping of [
      [extra],
      [replace, replace],
      [replace, extra, extra],
      [replace],
      [{ ...replace, clientLineKey: add.clientLineKey }, extra],
    ])
      await assert.rejects(create({ ...added, operationKey: randomUUID(), mapping }), {
        status: 409,
      });
    const keep = { ...original, action: "keep" };
    const keepAndAdd = {
      ...draft(),
      mapping: [extra, keep],
      quote: { ...input.quote, lines: [add] },
    };
    await assert.rejects(
      create({
        ...keepAndAdd,
        operationKey: randomUUID(),
        mapping: [extra, { ...keep, expectedItemRevision: 1 }],
      }),
      { status: 409 },
    );
    const retained = await read((await create(keepAndAdd)).amendmentID);
    assert.deepEqual(retained.lines[1].next, x.lines[0]);
    await assert.rejects(
      create({
        ...keepAndAdd,
        operationKey: randomUUID(),
        quote: { ...keepAndAdd.quote, terms: "New common terms" },
      }),
      { status: 409 },
    );
    const changed = await read(
      (await create({ ...draft(), quote: { ...input.quote, terms: "New common terms" } }))
        .amendmentID,
    );
    assert.equal(changed.allAffected, true);
    const remove = await read(
      (
        await create({
          ...draft(),
          mapping: [{ ...original, action: "remove" }],
          quote: { expiresAt: f.at(24) },
        })
      ).amendmentID,
    );
    assert.deepEqual([remove.totalMinor, remove.deltaMinor], [30000, -70000]);
    console.log(
      "PASS stable mapping on reordered same-name lines, added/removed lines, common terms and immutable original bindings",
    );
    const selfDraft = await draftAmendment(p, manager, {
      ...draft(),
      expectedActorID: f.manager.id,
    });
    const selfSubmit = { ...submit(selfDraft), expectedActorID: f.manager.id };
    await submitAmendment(p, manager, selfSubmit);
    const ownReview = await readAmendment(p, manager, source.caseID, selfDraft.amendmentID);
    const self = {
      ...selfSubmit,
      action: "review",
      expectedRevision: 2,
      operationKey: randomUUID(),
      selfReview: true,
      reason: "PRIVATE self",
      decision: "approved",
      confirmations: ownReview.review!.required,
    };
    await assert.rejects(reviewAmendment(p, manager, self), { status: 403 });
    const reject = {
      ...self,
      expectedActorID: f.admin.id,
      selfReview: false,
      decision: "rejected",
    };
    assert.equal((await reviewAmendment(p, x.admin, reject)).status, "rejected");
    assert.equal((await db.query("SELECT * FROM delivery_amendment_slots")).rowCount, 0);
    assert.equal((await submitAmendment(p, manager, selfSubmit)).status, "pending");
    assert.equal((await read(selfDraft.amendmentID)).status, "rejected");
    console.log(
      "PASS manager cannot self-review, cross-team concealed, rejection releases the slot, old replay never reopens it",
    );
    await db.query(`CREATE FUNCTION fail_formal() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced slot failure'; END $$;
      CREATE TRIGGER reject_slot AFTER INSERT ON delivery_amendment_slots FOR EACH ROW EXECUTE FUNCTION fail_formal()`);
    await assert.rejects(submitAmendment(p, f.actor, submit(a)));
    assert.equal((await read(a.amendmentID)).status, "draft");
    assert.equal((await db.query("SELECT 1 FROM delivery_amendment_slots")).rowCount, 0);
    await db.query("DROP TRIGGER reject_slot ON delivery_amendment_slots");
    const submissions = [submit(a), submit(b)];
    const raced = await Promise.allSettled(submissions.map((i) => submitAmendment(p, f.actor, i)));
    const won = raced.findIndex((i) => i.status === "fulfilled");
    assert.notEqual(won, -1);
    const lost = raced[1 - won];
    assert.ok(lost.status === "rejected" && lost.reason.status === 409);
    const pending = await submitAmendment(p, f.actor, submissions[won]);
    assert.equal(pending.status, "pending");
    const inspect = await readAmendment(p, manager, source.caseID, pending.amendmentID);
    const required = inspect.review!.required;
    assert.deepEqual(required.unknownCost, [inspect.lines[0].next!.lineId]);
    const decide = {
      ...submissions[won],
      action: "review",
      operationKey: randomUUID(),
      expectedRevision: 2,
      expectedActorID: f.manager.id,
      decision: "approved",
      selfReview: false,
      reason: "PRIVATE approved with unknown cost",
      confirmations: required,
    };
    await assert.rejects(
      reviewAmendment(p, manager, { ...decide, confirmations: { ...required, unknownCost: [] } }),
      { status: 409 },
    );
    await assert.rejects(reviewAmendment(p, manager, { ...decide, reason: " " }), { status: 400 });
    await assert.rejects(
      reviewAmendment(p, f.actor, { ...decide, expectedActorID: f.operator.id, selfReview: true }),
      { status: 403 },
    );
    const approved = await reviewAmendment(p, manager, decide);
    assert.equal(approved.status, "approved");
    assert.deepEqual(await reviewAmendment(p, manager, decide), approved);
    await assert.rejects(submitAmendment(p, f.actor, submissions[1 - won]), { status: 409 });
    assert.deepEqual(await databaseFingerprints(db, protectedRows), protectedRows);
    console.log(
      "PASS concurrent submission single formal proposal, signed review, explicit unknown cost and no business or payment writes",
    );
    await assert.rejects(
      db.query("DELETE FROM delivery_amendment_slots"),
      /Controlled amendment slot/,
    );
    await assert.rejects(db.query("DELETE FROM delivery_amendment_events"), /owned transaction/);
    const { down } = await import("../../src/migrations/20261217_120000_delivery_amendments");
    await db.query("BEGIN");
    try {
      await assert.rejects(
        down({ db: { execute: (q: string) => db.query(q) } } as unknown as MigrateDownArgs),
        /Preserve amendment history/,
      );
    } finally {
      await db.query("ROLLBACK");
    }
    await db.query("ALTER TABLE delivery_amendment_events DISABLE TRIGGER delivery_write");
    try {
      await db.query("UPDATE delivery_amendment_events SET signature=repeat('0',64) WHERE id=$1", [
        pending.amendmentID,
      ]);
    } finally {
      await db.query("ALTER TABLE delivery_amendment_events ENABLE TRIGGER delivery_write");
    }
    await assert.rejects(read(pending.amendmentID), { status: 503 });
    await assert.rejects(reviewAmendment(p, manager, decide), { status: 503 });
    const y = await resourceFixture(p, db, "amendment");
    await partial(y, 37);
    const basis = {
      ...common,
      ...y.source,
      previousFingerprint: y.source.contractFingerprint,
      expectedActorID: y.f.admin.id,
    };
    const reference = { ...original, itemID: y.itemID, lineId: y.lineId };
    const header = { ...draft(), ...basis };
    const removeFraction = {
      ...header,
      mapping: [{ ...reference, action: "remove" }],
      quote: { expiresAt: y.f.at(24) },
    };
    await assert.rejects(draftAmendment(p, y.admin, removeFraction), { status: 409 });
    const { readCaseProgress } = await import("../../src/server/delivery/case-progress");
    const incomplete = (await readCaseProgress(p, y.manager, y.source.caseID)).items[0];
    assert.deepEqual([incomplete.done, incomplete.remaining], [37, 563]);
    console.log(
      "PASS protected history, damaged proof closed, no rounding 37 minutes or 563 remaining minutes",
    );
    const newLine = structuredClone(y.body.quote.lines[0]);
    newLine.serviceWindow.startsAt = y.f.at(3);
    newLine.quantity = 1;
    const adminDraft = () => ({
      ...header,
      operationKey: randomUUID(),
      mapping: [
        { ...reference, action: "keep" },
        { action: "add", clientLineKey: newLine.clientLineKey },
      ],
      quote: { ...y.body.quote, lines: [newLine] },
    });
    const admin = await draftAmendment(p, y.admin, adminDraft());
    const sub = { ...submit(admin), ...basis };
    await submitAmendment(p, y.admin, sub);
    const info = await readAmendment(p, y.admin, y.source.caseID, admin.amendmentID);
    const approve = {
      ...self,
      ...sub,
      action: "review",
      expectedRevision: 2,
      operationKey: randomUUID(),
      confirmations: info.review!.required,
    };
    await assert.rejects(reviewAmendment(p, y.admin, { ...approve, selfReview: false }), {
      status: 403,
    });
    await assert.rejects(reviewAmendment(p, y.admin, { ...approve, reason: " " }), { status: 400 });
    await y.f.retirePrice({ id: newLine.priceID, revision: 3 });
    await assert.rejects(reviewAmendment(p, y.admin, approve), { status: 409 });
    await reviewAmendment(p, y.manager, {
      ...approve,
      expectedActorID: y.f.manager.id,
      selfReview: false,
      decision: "rejected",
    });
    newLine.priceID = (await y.f.createPrice({ unit: "per-hour" })).id;
    const valid = await draftAmendment(p, y.admin, adminDraft());
    const request = { ...submit(valid), ...basis };
    await submitAmendment(p, y.admin, request);
    const check = await readAmendment(p, y.admin, y.source.caseID, valid.amendmentID);
    const selfApproval = {
      ...approve,
      operationKey: randomUUID(),
      amendmentID: valid.amendmentID,
      fingerprint: valid.fingerprint,
      confirmations: check.review!.required,
    };
    assert.equal((await reviewAmendment(p, y.admin, selfApproval)).status, "approved");
    console.log(
      "PASS fresh reference rechecked on approval, stale retirement rejected, admin self-review requires explicit consent and reason",
    );
    const { reviewBoundaries } = await import("../helpers/delivery-amendment-review");
    await reviewBoundaries(p, db, y, selfApproval);
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

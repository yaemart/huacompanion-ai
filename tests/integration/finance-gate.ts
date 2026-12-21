import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";
await financePreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { gateFixture } = await import("../helpers/finance-gate-fixture");
    const expiring = await gateFixture(p, db);
    await db.query(`CREATE FUNCTION delay_pending() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.action='confirm' THEN
      PERFORM pg_sleep(greatest(0,extract(epoch FROM expires_at-clock_timestamp()))) FROM delivery_arrangements WHERE id=NEW.arrangement_id;
    END IF;
    RETURN NEW; END $$;
    CREATE TRIGGER delay_pending BEFORE INSERT ON delivery_resource_events FOR EACH ROW EXECUTE FUNCTION delay_pending()`);
    try {
      await assert.rejects(expiring.book(undefined, 3000), { status: 409 });
    } finally {
      await db.query(
        "DROP TRIGGER delay_pending ON delivery_resource_events; DROP FUNCTION delay_pending()",
      );
    }
    const item = expiring.base.itemID;
    assert.deepEqual(
      (await db.query("SELECT phase FROM delivery_arrangements WHERE item_id=$1", [item])).rows,
      [{ phase: "reserved" }],
    );
    assert.equal(
      (
        await db.query(
          "SELECT 1 FROM delivery_resource_usage WHERE item_id=$1 AND (phase<>'reserved' OR expires_at>clock_timestamp())",
          [item],
        )
      ).rowCount,
      0,
    );
    const e = expiring.a;
    await e.send(await e.command(await e.pay(30000), e.part(0, 0, 30000)));
    assert.equal((await expiring.customer()).items[0].schedule, null);
    const afterExpiry = await expiring.staff();
    assert.equal(afterExpiry.state, "itemized");
    assert.equal(afterExpiry.stage, "accepted");
    assert.equal(afterExpiry.items[0].schedule, null);
    console.log("PASS FIN04 expired pending confirmation rolls back before funding");
    const x = await gateFixture(p, db);
    const booking = await x.book();
    assert.equal(booking.result.status, "pending");
    const pending = await x.customer();
    assert.equal(pending.items[0].schedule, null);
    const internal = await x.staff();
    assert.equal(internal.state, "itemized");
    assert.equal(internal.items[0].schedule, null);
    assert.equal(internal.items[0].arrangement, "confirmed");
    assert.equal(internal.items[0].payment, "pending");
    assert.equal(internal.stage, "accepted");
    assert.equal(pending.stage, "accepted");
    const { pauseItem, resumeItem, recordWork } =
      await import("../../src/server/delivery/execution");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { sql } = await import("@payloadcms/db-postgres");
    const { a } = x;
    const { actor } = a.f;
    const cash = await a.pay(140000);
    const paidSibling = await a.send(await a.command(cash, a.part(1, 0, 100)));
    assert.equal((await x.read()).payment, "pending");
    const { fundsGate } = await import("../../src/server/finance/gate");
    const { dbTime } = await import("../../src/server/delivery/capacity");
    const gate = (changes: object = {}) =>
      financeStorage(p, true, async (ctx) =>
        fundsGate(ctx, { ...x.base, ...changes }, "schedule", await dbTime(ctx)),
      );
    const schedule = await a.send(await a.command(paidSibling, a.part(0, 0, 30000)));
    for (const change of [
      { lineId: randomUUID() },
      { itemID: x.base.itemID + 1 },
      { quoteID: x.base.quoteID + 1 },
      { quoteRevision: x.base.quoteRevision + 1 },
      { contractFingerprint: "0".repeat(64) },
    ]) {
      assert.equal((await gate(change)).payment, "pending");
    }
    const visible = await x.customer();
    assert.equal(visible.stage, "scheduled");
    assert.equal(visible.items[0].schedule?.location, "Private meeting location");
    assert.doesNotMatch(JSON.stringify(visible), /proofID|proofDigest|rootID|payerRef/);
    await booking.wait();
    await assert.rejects(x.start(), { status: 409 });
    await a.send(await a.command(schedule, a.part(0, 1, 70000, 2, 1)));
    const started = await x.start();
    assert.equal(started.status, "in-progress");
    const work = (revision: number) => ({
      ...x.execution(revision),
      unit: "minute",
      amount: 30,
      performedAt: new Date().toISOString(),
      goal: "unknown",
      summary: "Partial delivery",
      complete: false,
      actionTaken: "Fictional work",
      evidence: "Private report",
    });
    await recordWork(p, actor, work(4));
    const proof = async () =>
      (
        await db.query(
          "SELECT details->'payment' AS proof FROM delivery_arrangements WHERE item_id=$1 ORDER BY revision DESC LIMIT 1",
          [x.base.itemID],
        )
      ).rows[0].proof;
    const data = await proof();
    assert.equal(data.payment, "verified");
    assert.equal(data.proofID, a.termsID);
    assert.match(data.proofDigest, /^[0-9a-f]{64}$/);
    const { observeLifecycleRace } = await import("../helpers/quote-lifecycle-race-fixture");
    const hold = async (
      paymentID: number,
      reason: string,
      stop?: (req: Partial<import("payload").PayloadRequest>) => Promise<void>,
    ) =>
      financeStorage(p, false, async ({ query, req }) => {
        if (stop) await stop(req);
        await query(
          sql`INSERT INTO finance_adjustment_blocks(root_id,reason) SELECT id,${reason} FROM finance_payment_roots WHERE payment_id=${paymentID}`,
        );
      });
    const backdated = work(5);
    let barrier: Parameters<typeof hold>[2];
    const [frozen, denied] = await observeLifecycleRace(
      p,
      726271,
      (stop) => {
        barrier = stop;
        return () => {
          barrier = undefined;
        };
      },
      () => hold(cash.objectID, "refund", barrier),
      () => recordWork(p, actor, backdated),
    );
    if ("error" in frozen) throw frozen.error;
    assert.ok("error" in denied);
    assert.equal(Reflect.get(denied.error as Error, "status"), 409);
    await assert.rejects(recordWork(p, actor, backdated), { status: 409 });
    assert.equal((await x.customer()).items[0].schedule, null);
    const progress = await x.staff();
    assert.equal(progress.state, "itemized");
    assert.equal(progress.items[0].done, 30);
    assert.equal(progress.items[0].schedule, null);
    await pauseItem(p, actor, { ...x.execution(5), reason: "Recheck funds" });
    await assert.rejects(resumeItem(p, actor, x.execution(6)), { status: 409 });
    assert.equal(
      (
        await db.query(
          "SELECT count(*) n FROM delivery_arrangements WHERE item_id=$1 AND revision>6",
          [x.base.itemID],
        )
      ).rows[0].n,
      "0",
    );
    console.log(
      "PASS FIN04 pending hidden in both views, staged coverage, early start, current holds, no backdated release",
    );
    const { changeDecisionGrant } = await import("../../src/server/delivery/decision-grants");
    const { decideDelivery } = await import("../../src/server/delivery/decisions");
    const { manager } = a.f.x;
    await changeDecisionGrant(p, manager, {
      protocol: "delivery-decision-grant-v1",
      action: "grant",
      caseID: a.f.caseID,
      customerID: a.f.body.expectedCustomerID,
      expectedActorID: manager.id,
      operationKey: randomUUID(),
      expectedRevision: 0,
      expectedViewRevision: 1,
      basis: "self",
      evidence: "Verified fictional case holder",
      validUntil: a.f.x.f.at(3),
    });
    const offer = (await x.customer()).items[0];
    const dispute = {
      ...offer.target,
      protocol: "delivery-decision-v1",
      operationKey: randomUUID(),
      choice: "dispute",
      explicit: true,
      reason: "Check completed work",
    };
    assert.equal((await decideDelivery(p, a.f.principal, dispute)).status, "disputed");
    assert.equal((await x.customer()).items[0].status, "disputed");
    await assert.rejects(resumeItem(p, actor, x.execution(6)), { status: 409 });
    for (const mode of ["waived", "zero", "deadline"] as const) {
      const y = await gateFixture(p, db, mode);
      let paidID = 0;
      if (mode === "deadline") {
        assert.equal((await y.read()).payment, "pending");
        const paid = await y.a.pay(100000);
        paidID = paid.objectID;
        await y.a.send(await y.a.command(paid, y.a.part(0, 0, 100000)));
        assert.equal((await y.read()).payment, "verified");
      } else assert.equal((await y.read()).payment, "no-prepayment");
      if (mode === "waived") {
        await db.query("ALTER TABLE finance_transfer_pairs RENAME TO unavailable_pairs");
        try {
          await assert.rejects(y.read(), { status: 503 });
        } finally {
          await db.query("ALTER TABLE unavailable_pairs RENAME TO finance_transfer_pairs");
        }
      }
      const b = await y.book(mode === "zero" ? 6000 : undefined);
      assert.equal(b.result.status, "ready");
      await b.wait();
      assert.equal((await y.start()).status, "in-progress");
      if (mode === "zero") {
        // The report was true at submission. Delay its receipt beyond the slot.
        await db.query(`CREATE FUNCTION delay_gate_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.action='work' THEN
          PERFORM pg_sleep(greatest(0,extract(epoch FROM ends_at-clock_timestamp()))) FROM delivery_arrangements WHERE id=NEW.arrangement_id;
        END IF;
        RETURN NEW; END $$;
        CREATE TRIGGER delay_gate_receipt BEFORE INSERT ON delivery_resource_events FOR EACH ROW EXECUTE FUNCTION delay_gate_receipt()`);
        try {
          await assert.rejects(recordWork(p, y.a.f.actor, { ...work(4), ...y.execution(4) }), {
            status: 409,
          });
        } finally {
          await db.query(
            "DROP TRIGGER delay_gate_receipt ON delivery_resource_events; DROP FUNCTION delay_gate_receipt()",
          );
        }
        assert.equal((await y.customer()).items[0].done, 0);
      }
      if (mode === "deadline") {
        const find = p.findByID.bind(p);
        let held = false;
        const cmd = { ...work(4), ...y.execution(4) };
        const [written, blocked] = await observeLifecycleRace(
          p,
          726271,
          (stop) => {
            p.findByID = (async (opts: Parameters<typeof find>[0]) => {
              const result = await find(opts);
              if (!held && opts.collection === "service-cases") {
                held = true;
                await stop(opts.req!);
              }
              return result;
            }) as typeof find;
            return () => {
              p.findByID = find;
            };
          },
          () => recordWork(p, y.a.f.actor, cmd),
          () => hold(paidID, "unknown"),
        );
        if ("error" in written) throw written.error;
        if ("error" in blocked) throw blocked.error;
        assert.deepEqual(await recordWork(p, y.a.f.actor, cmd), written.value);
        await assert.rejects(recordWork(p, y.a.f.actor, { ...work(5), ...y.execution(5) }), {
          status: 409,
        });
        assert.equal((await y.customer()).items[0].done, 30);
        continue;
      }
      await pauseItem(p, y.a.f.actor, { ...y.execution(4), reason: "Replan" });
      const resumed = await resumeItem(p, y.a.f.actor, y.execution(5));
      assert.equal(resumed.status, "pending");
      assert.equal((await y.customer()).items[0].schedule, null);
    }
    console.log(
      "PASS FIN04 funds before resources, explicit waiver, zero price, fixed cutoff, resume to pending only",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

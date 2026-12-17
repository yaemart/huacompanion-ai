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
  assert.equal(
    (await db.query("SELECT delivery_storage_owner($1) AS ok", [token])).rows[0].ok,
    true,
  );
  assert.equal(
    (await db.query("SELECT to_regclass('delivery_resource_pools')::text AS name")).rows[0].name,
    "delivery_resource_pools",
  );
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { resourceFixture, at, releaseFixture } =
      await import("../helpers/delivery-resource-fixture");
    const {
      registerCapacity,
      reserveResources,
      confirmArrangement,
      startItem,
      releaseResources,
      readArrangement,
    } = await import("../../src/server/delivery/resources");
    const a = await resourceFixture(p, db),
      b = await resourceFixture(p, db);
    const noBackup = await resourceFixture(p, db, false);
    const enabled = async (x: typeof a) => registerCapacity(p, x.manager, x.capacity());
    const t = Date.now() + 3600000;
    const snapshot = async () =>
      (await databaseFingerprints(db)).filter((r) => r.table.startsWith("delivery_"));
    const denied = async (run: () => Promise<unknown>, status = 409) => {
      const before = await snapshot();
      await assert.rejects(run, { status });
      assert.deepEqual(await databaseFingerprints(db, before), before);
    };
    await denied(() => reserveResources(p, a.manager, a.reserve(t, t + 60000)));
    await denied(
      () => registerCapacity(p, a.f.actor, { ...a.capacity(), expectedActorID: a.f.operator.id }),
      403,
    );
    await denied(() => registerCapacity(p, a.manager, { ...a.capacity(), capacity: 2 }));
    await enabled(a);
    await enabled(b);
    await enabled(noBackup);
    await denied(() => reserveResources(p, noBackup.manager, noBackup.reserve(t, t + 60000)));
    const shared = {
      ...a.capacity([a.f.capability.id, b.f.capability.id]),
      subjectID: a.f.other.id,
      expectedActorID: a.f.admin.id,
    };
    await denied(
      () => registerCapacity(p, a.manager, { ...shared, expectedActorID: a.f.manager.id }),
      403,
    );
    assert.deepEqual(
      await registerCapacity(p, a.admin, shared),
      await registerCapacity(p, a.admin, shared),
    );
    await denied(() => registerCapacity(p, a.admin, { ...shared, operationKey: randomUUID() }));
    await denied(
      () => reserveResources(p, a.manager, { ...a.reserve(t, t + 60000), poolIDs: [] }),
      400,
    );
    await denied(
      () =>
        reserveResources(p, a.manager, {
          ...b.reserve(t, t + 60000),
          expectedActorID: a.f.manager.id,
        }),
      404,
    );
    await denied(() =>
      reserveResources(p, a.manager, { ...a.reserve(t, t + 60000), lineId: randomUUID() }),
    );
    const read = (x: typeof a) => readArrangement(p, x.manager, x.source.caseID, x.itemID);
    const beforeFailure = await snapshot();
    await db.query(`CREATE FUNCTION fail_resource_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'forced resource audit failure'; END $$;
      CREATE TRIGGER forced_failure BEFORE INSERT ON delivery_resource_events FOR EACH ROW EXECUTE FUNCTION fail_resource_audit()`);
    try {
      await assert.rejects(
        reserveResources(p, a.manager, a.reserve(t, t + 60000)),
        (err: unknown) =>
          err instanceof Error && String(err.cause).includes("forced resource audit failure"),
      );
    } finally {
      await db.query(
        "DROP TRIGGER forced_failure ON delivery_resource_events; DROP FUNCTION fail_resource_audit()",
      );
    }
    assert.deepEqual(await databaseFingerprints(db, beforeFailure), beforeFailure);
    const { observeLifecycleRace } = await import("../helpers/quote-lifecycle-race-fixture");
    const { providerCapabilityCommand } = await import("../../src/server/catalog/capabilities");
    for (const [first, second] of [
      [a, b],
      [b, a],
    ] as const) {
      const v = (await read(first)).revision;
      const left = first.reserve(t, t + 60000, v);
      const right = second.reserve(t, t + 60000, (await read(second)).revision);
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
        () => reserveResources(p, first.manager, left),
        () => reserveResources(p, second.manager, right),
      );
      if ("error" in winner) throw winner.error;
      assert.ok("error" in loser);
      assert.equal((loser.error as { status: number }).status, 409);
      assert.deepEqual(await reserveResources(p, first.manager, left), winner.value);
      await denied(() => reserveResources(p, first.manager, { ...left, location: "changed" }));
      await assert.rejects(readArrangement(p, second.manager, first.source.caseID, first.itemID), {
        status: 404,
      });
      assert.equal((await read(second)).revision, right.expectedItemRevision);
      const adjacent = await reserveResources(
        p,
        second.manager,
        second.reserve(t + 60000, t + 120000, right.expectedItemRevision),
      );
      await releaseResources(p, second.manager, {
        ...second.command(adjacent.revision),
        reason: "No longer required",
      });
      await releaseResources(p, first.manager, { ...first.command(v + 1), reason: "Reschedule" });
    }
    console.log(
      "PASS DLV03/07 both lock orders, one shared seat, adjacent windows, all-or-none, owner scope and signed replay",
    );
    const now = async () =>
      Number(
        (await db.query("SELECT floor(extract(epoch FROM clock_timestamp())*1000) ms")).rows[0].ms,
      );
    const lateStart = Math.max(a.windowStart, (await now()) + 5000);
    const expiring = {
      ...a.reserve(lateStart, lateStart + 60000, (await read(a)).revision),
      expiresAt: at(lateStart),
    };
    const saved = await reserveResources(p, a.manager, expiring);
    await db.query(
      "SELECT pg_sleep(GREATEST(0,extract(epoch from $1::timestamptz-clock_timestamp())+0.05))",
      [expiring.expiresAt],
    );
    await denied(() => confirmArrangement(p, a.manager, a.confirm(saved.revision)));
    const { readCustomerDelivery } = await import("../../src/server/delivery/decisions");
    const customerItem = async (y: typeof a) =>
      (await readCustomerDelivery(p, y.principal, y.source.caseID)).items[0];
    const stale = await customerItem(a);
    assert.equal(stale.status, "pending");
    assert.deepEqual(stale.options, []);
    // Reuse the overlapping seat before the first holder reports its expired reservation.
    const r = await reserveResources(
      p,
      b.manager,
      b.reserve(lateStart + 30000, lateStart + 60000, (await read(b)).revision),
    );
    const late = await releaseResources(p, a.manager, {
      ...a.command(saved.revision),
      reason: "Expired hold reported late",
    });
    const phantom = (
      await db.query(
        `SELECT count(*)::int n FROM delivery_resource_usage
      WHERE item_id=$1 AND starts_at=$2 AND ends_at>starts_at`,
        [a.itemID, at(lateStart)],
      )
    ).rows[0].n;
    assert.equal(phantom, 0);
    await denied(
      () => confirmArrangement(p, b.manager, { ...b.confirm(r.revision), source: "verbal" }),
      400,
    );
    await providerCapabilityCommand(p, b.manager, {
      action: "pause",
      operationKey: randomUUID(),
      expectedActorID: b.f.manager.id,
      teamID: b.f.team.id,
      expectedRevision: 2,
      id: b.f.capability.id,
      reason: "No longer available",
    });
    await denied(() => confirmArrangement(p, b.manager, b.confirm(r.revision)));
    assert.equal((await customerItem(b)).status, "paused");
    await releaseResources(p, b.manager, {
      ...b.command(r.revision),
      reason: "Supplier cancelled",
    });
    console.log(
      "PASS DLV03/05 expiry, missing backup, paused qualification, release without requalifying",
    );
    const start = Math.max(a.windowStart, (await now()) + 6000);
    const hold = await reserveResources(
      p,
      a.manager,
      a.reserve(start, start + 120000, late.revision),
    );
    const arrangement = await confirmArrangement(p, a.manager, a.confirm(hold.revision));
    const cmd = a.command(arrangement.revision, a.f.operator);
    const go = () => startItem(p, a.f.actor, cmd);
    assert.equal((await read(a)).payment, "pending");
    await denied(() => startItem(p, a.f.actor, { ...cmd, paid: true, screenshot: "receipt" }), 400);
    await db.query(
      "SELECT pg_sleep(GREATEST(0,extract(epoch from $1::timestamptz-clock_timestamp())+0.05))",
      [at(start)],
    );
    await denied(go);
    await db.query(
      "CREATE TABLE fixture_delivery_clearance(id serial PRIMARY KEY,item_id integer NOT NULL,body text NOT NULL,signature text NOT NULL)",
    );
    await releaseFixture(p, db, a, "verified", a.f.at(-1));
    await denied(go);
    await releaseFixture(p, db, a, "verified", a.f.at(26), { contractFingerprint: "0".repeat(64) });
    await denied(go);
    await releaseFixture(p, db, a, "no-prepayment", a.f.at(26));
    assert.equal((await read(a)).status, "ready");
    await releaseFixture(p, db, a, "revoked", a.f.at(26));
    await denied(go);
    await releaseFixture(p, db, a, "verified", a.f.at(26));
    const changeDetails = async (details: unknown) => {
      await db.query("BEGIN");
      try {
        await db.query("ALTER TABLE delivery_arrangements DISABLE TRIGGER delivery_write");
        await db.query(
          "UPDATE delivery_arrangements SET details=$1 WHERE item_id=$2 AND phase='confirmed'",
          [details, a.itemID],
        );
        await db.query("ALTER TABLE delivery_arrangements ENABLE TRIGGER delivery_write");
        await db.query("COMMIT");
      } catch (error) {
        await db.query("ROLLBACK");
        throw error;
      }
    };
    const details = (
      await db.query(
        "SELECT details FROM delivery_arrangements WHERE item_id=$1 AND phase='confirmed'",
        [a.itemID],
      )
    ).rows[0].details;
    await changeDetails({ ...details, executor: "Unverified replacement" });
    try {
      await assert.rejects(read(a), { status: 503 });
      await denied(go, 503);
    } finally {
      await changeDetails(details);
    }
    const begun = await go();
    assert.equal(begun.status, "in-progress");
    assert.deepEqual(await go(), begun);
    await denied(() => startItem(p, a.f.actor, { ...cmd, operationKey: randomUUID() }));
    await releaseResources(p, a.manager, {
      ...a.command(begun.revision),
      reason: "Supplier stopped",
    });
    const usage = await db.query(
      "SELECT * FROM delivery_resource_usage WHERE item_id=$1 AND starts_at=$2",
      [a.itemID, at(start)],
    );
    assert.equal(usage.rowCount, 2);
    for (const row of usage.rows) {
      assert.ok(row.ends_at.getTime() >= start && row.ends_at.getTime() < start + 120000);
    }
    assert.equal((await read(a)).status, "paused");
    await assert.rejects(db.query("DELETE FROM delivery_resource_events"), /owned transaction/);
    const { downgradeDelivery } = await import("../helpers/delivery-storage-fixture");
    await db.query("BEGIN");
    try {
      await assert.rejects(downgradeDelivery(db), /Preserve delivery history/);
    } finally {
      await db.query("ROLLBACK");
    }
    const { resourceRaces } = await import("../helpers/delivery-resource-races");
    await resourceRaces(p, db);
    const vendor = await resourceFixture(p, db, "supplier");
    await registerCapacity(p, vendor.manager, {
      ...vendor.capacity(),
      poolName: "Verified translation desk",
      capacity: 2,
    });
    const slot = await reserveResources(p, vendor.manager, vendor.reserve(t, t + 60000));
    const offer = { ...vendor.confirm(slot.revision), executor: "Fixture interpreter" };
    await denied(() => confirmArrangement(p, vendor.manager, offer));
    await denied(() => confirmArrangement(p, vendor.manager, { ...offer, source: "verbal" }), 400);
    const written = {
      ...offer,
      source: "written-provider",
      reference: "Provider booking confirmation",
    };
    await denied(() =>
      confirmArrangement(p, vendor.manager, { ...written, validUntil: at(t + 1) }),
    );
    const approved = await confirmArrangement(p, vendor.manager, written);
    assert.equal(approved.status, "pending");
    assert.equal((await read(vendor)).arrangement, "confirmed");
    await releaseResources(p, vendor.manager, {
      ...vendor.command(approved.revision),
      reason: "Provider cancelled before start",
    });
    assert.equal((await read(vendor)).arrangement, "needs-replan");
    assert.equal(
      (
        await db.query(
          "SELECT count(*)::int n FROM delivery_resource_usage WHERE item_id=$1 AND starts_at<ends_at",
          [vendor.itemID],
        )
      ).rows[0].n,
      0,
    );
    console.log(
      "PASS DLV05 named provider rejects verbal or short confirmation, accepts written booking, releases future seat only",
    );
    console.log(
      "PASS DLV03/05 trusted terms only, expiry, revocation, verified start, release preserves elapsed occupancy",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

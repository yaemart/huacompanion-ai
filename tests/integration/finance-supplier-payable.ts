import type { PostgresAdapter, MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";
await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-supplier-payable");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { runFinanceJourney } = await import("../helpers/finance-journey");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { x, target } = await runFinanceJourney(p, db, undefined, true);
    const migration = await import("../../src/migrations/20261225_223000_finance_service_evidence");
    const adapter = {
      db: { execute: (statement: string) => db.query(statement) },
    } as unknown as MigrateDownArgs & MigrateUpArgs;
    await db.query("BEGIN");
    try {
      await migration.down(adapter);
      await migration.up(adapter);
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
    const { supplierJourney } = await import("../helpers/finance-journey");
    const success = await supplierJourney(p, db);
    console.log("PASS T18 two distinct assigned suppliers reported 60 and 120 minutes");
    const { serviceBasis } = await import("../../src/server/finance/service-evidence");
    const basis = (item: number, segment: string = randomUUID()) =>
      financeStorage(p, true, (ctx) => serviceBasis(ctx, item, segment));
    const missing = await basis(x.itemID);
    assert.equal(missing.status, "missing");
    assert.deepEqual(missing.reasons, ["contract", "acceptance"]);
    const idle = await basis(target.itemID!);
    assert.equal(idle.status, "missing");
    assert.ok(idle.reasons.includes("assignment"));
    assert.equal((await db.query("SELECT count(*)::int n FROM finance_payables")).rows[0].n, 0);
    console.log(
      "PASS F20 original 180 minutes, 420 cancelled, retained 300 and idle replacement do not establish payables",
    );
    const { supplierFixture } = await import("../helpers/finance-supplier-payable");
    const { allocationRace } = await import("../helpers/finance-allocate-fixture");
    const { digestOutflow } = await import("../../src/lib/finance/digest");
    const { parseOutflow } = await import("../../src/lib/finance/outflow-protocol");
    const f = await supplierFixture(p, db, success);
    const a = await f.item(),
      b = await f.item(true);
    const cmd = async (id: number, key: string) => {
      const result = await basis(id, key);
      assert.equal(result.status, "verified");
      return f.proposal(result.fields);
    };
    const bad = a.record();
    await assert.rejects(f.send({ ...bad, proof: { ...bad.proof, unitMinor: 20000 } }), {
      status: 403,
    });
    for (const patch of [
      { executor: "Another interpreter" },
      { validUntil: "2020-01-01T00:00:00.000Z" },
      { to: 61 },
      { providerID: b.contract.providerID },
    ]) {
      await assert.rejects(f.send(a.record(patch)), { status: 409 });
    }
    const pending = a.record({ dispute: "open" });
    await assert.rejects(f.send(a.record({ reviewerID: pending.expectedActorID })), {
      status: 403,
    });
    await assert.rejects(f.send({ ...pending, proof: { ...pending.proof, acceptanceRef: null } }), {
      status: 400,
    });
    const driver = p.db as unknown as PostgresAdapter;
    const transaction = driver.drizzle.transaction.bind(driver.drizzle);
    let committed = false;
    driver.drizzle.transaction = (async (fn, options) => {
      if (committed && options?.accessMode === "read only") throw Error("Unavailable");
      const value = await transaction(fn as never, options);
      if (options?.accessMode === "read write") {
        committed = true;
        throw Error("Lost response");
      }
      return value;
    }) as typeof transaction;
    try {
      await assert.rejects(f.send(pending), { status: 503, outcome: "commit-unknown" });
    } finally {
      driver.drizzle.transaction = transaction;
    }
    const recorded = await f.send(pending);
    assert.deepEqual(await f.send(pending), recorded);
    assert.equal((await basis(a.itemID, pending.segmentKey)).status, "missing");
    const challenged = a.record({ from: 30 });
    await f.send(challenged);
    const challengedBasis = await basis(a.itemID, challenged.segmentKey);
    assert.equal(challengedBasis.status, "missing");
    assert.deepEqual(challengedBasis.reasons, ["dispute"]);
    const corrected = a.record(
      { disputeRef: pending.proof.disputeRef },
      pending.segmentKey,
      digestOutflow(parseOutflow(pending)),
    );
    await f.send(corrected);
    await assert.rejects(f.send({ ...pending, operationKey: randomUUID() }), { status: 409 });
    const one = await cmd(a.itemID, corrected.segmentKey);
    await assert.rejects(f.propose({ ...one, amountMinor: 9999 }), { status: 409 });
    await assert.rejects(f.propose({ ...one, beneficiaryRef: b.contract.beneficiaryRef }), {
      status: 409,
    });
    const snapshot = async () =>
      (
        await db.query(`SELECT (SELECT count(*) FROM finance_events) events,
    (SELECT count(*) FROM finance_receipts) receipts,(SELECT count(*) FROM finance_outflows) journal,
    (SELECT count(*) FROM finance_service_segments) segments,(SELECT count(*) FROM finance_payables) payables`)
      ).rows[0];
    const before = await snapshot();
    await db.query(
      "ALTER TABLE finance_receipts ADD CONSTRAINT reject_payable CHECK(action<>'propose-payable') NOT VALID",
    );
    try {
      await assert.rejects(f.propose(one), { status: 503 });
    } finally {
      await db.query("ALTER TABLE finance_receipts DROP CONSTRAINT reject_payable");
    }
    assert.deepEqual(await snapshot(), before);
    await db.query(`CREATE FUNCTION corrupt_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN NEW.signature:=repeat('0',64); RETURN NEW; END $$;
 CREATE TRIGGER corrupt_receipt BEFORE INSERT ON finance_receipts FOR EACH ROW EXECUTE FUNCTION corrupt_receipt()`);
    try {
      await assert.rejects(f.propose(one), { status: 503 });
    } finally {
      await db.query(
        "DROP TRIGGER corrupt_receipt ON finance_receipts; DROP FUNCTION corrupt_receipt()",
      );
    }
    assert.deepEqual(await snapshot(), before);
    const half = await cmd(a.itemID, challenged.segmentKey);
    const [winner, loser] = await allocationRace(p)(
      () => f.propose(one),
      () => f.propose(half),
    );
    if ("error" in winner) throw winner.error;
    assert.ok("error" in loser);
    assert.equal(Reflect.get(loser.error as object, "status"), 409);
    const saved = await f.propose(one);
    assert.deepEqual(saved, winner.value);
    await assert.rejects(f.propose({ ...one, operationKey: randomUUID() }), { status: 409 });
    const confirm = f.approval(one, saved.objectID);
    await assert.rejects(f.approve({ ...confirm, contractVersion: 2 }), { status: 409 });
    const alias = (
      await success.x.a.f.make(
        (
          await db.query("SELECT person_id FROM finance_staff_bindings WHERE staff_id=$1", [
            one.expectedActorID,
          ])
        ).rows[0].person_id,
      )
    ).user;
    await success.x.a.grant(Number(alias.id), "approve-payable", 1);
    const { payableCommand } = await import("../../src/server/finance/commands");
    await assert.rejects(
      payableCommand(p, { kind: "staff", user: alias }, { ...confirm, expectedActorID: alias.id }),
      { status: 403 },
    );
    await f.approve(confirm);
    const next = b.record();
    await f.send(next);
    const two = await cmd(b.itemID, next.segmentKey);
    const other = await f.propose(two);
    const { readCustomerDelivery, decideDelivery } =
      await import("../../src/server/delivery/decisions");
    const { principal, caseID } = success.x.a.f;
    const decide = async (choice: "dispute" | "accept") => {
      const view = await readCustomerDelivery(p, principal, caseID);
      const item = view.items.find((i) => i.target.itemID === b.itemID)!;
      assert.ok(item.options.includes(choice));
      return decideDelivery(p, principal, {
        ...item.target,
        protocol: "delivery-decision-v1",
        operationKey: randomUUID(),
        choice,
        explicit: true,
        ...(choice === "dispute" ? { reason: "Review completed supplier service" } : {}),
      });
    };
    const approval = f.approval(two, other.objectID);
    assert.equal((await decide("dispute")).status, "disputed");
    await assert.rejects(f.approve(approval), { status: 409 });
    assert.equal((await decide("accept")).status, "accepted");
    await f.approve(approval);
    const rows = await db.query(
      "SELECT beneficiary,amount_minor::int amount,contract_version FROM finance_payables WHERE case_id=$1 ORDER BY payable_id",
      [success.x.a.f.caseID],
    );
    assert.deepEqual(
      rows.rows.map((r) => [r.beneficiary, r.amount]),
      [
        [a.contract.beneficiaryRef, 10000],
        [b.contract.beneficiaryRef, 24000],
      ],
    );
    await assert.rejects(f.send(a.record({ unitMinor: 12000 })), { status: 409 });
    const validFrom = new Date().toISOString();
    const renewal = {
      ...a.contract,
      contractVersion: 2,
      priceVersion: 2,
      unitMinor: 11000,
      validFrom,
    };
    await assert.rejects(f.send(a.record(renewal)), { status: 409 });
    // Retire the replacement rate. The repeat fixture installs a new 100/hour customer price.
    await success.x.a.f.x.f.retirePrice({ id: success.x.next.priceID, revision: 3 });
    const repeat = await supplierJourney(p, db, {
      team: success.x.a.f.x.f.team,
      providerID: a.contract.providerID,
    });
    const f2 = await supplierFixture(p, db, repeat);
    const c = await f2.item();
    const all = c.record(renewal);
    const part = c.record({ ...renewal, to: 30 });
    await f2.send(all);
    await f2.send(part);
    const offer = async (key: string) => {
      const result = await basis(c.itemID, key);
      assert.equal(result.status, "verified");
      return f2.proposal(result.fields);
    };
    const total = await offer(all.segmentKey);
    const first = await offer(part.segmentKey);
    const [accepted, conflict] = await allocationRace(p)(
      () => f2.propose(first),
      () => f2.propose(total),
    );
    if ("error" in accepted) throw accepted.error;
    assert.ok("error" in conflict);
    assert.equal(Reflect.get(conflict.error as object, "status"), 409);
    const partial = await f2.propose(first);
    assert.deepEqual(partial, accepted.value);
    await f2.approve(f2.approval(first, partial.objectID));
    const { readOperatingFacts } = await import("../../src/server/finance/operating-facts");
    const reader = (await repeat.x.a.f.make(randomUUID())).user;
    await repeat.x.a.grant(Number(reader.id), "reconcile", 1);
    const segment = async (id: number) =>
      (await readOperatingFacts(p, reader, repeat.x.a.f.caseID)).delivery.find(
        (d) => d.itemID === id,
      )!;
    const halfCost = await segment(c.itemID);
    assert.equal(halfCost.reported, 60);
    assert.equal(halfCost.uncovered, 30);
    assert.deepEqual(
      halfCost.approvedSegments.map((s) => [s.from, s.to]),
      [[0, 30]],
    );
    const rest = c.record({ ...renewal, from: 30 });
    await f2.send(rest);
    const last = await offer(rest.segmentKey);
    const receipt = await f2.propose(last);
    await f2.approve(f2.approval(last, receipt.objectID));
    const extra = await f2.item(true);
    const started = extra.record({ to: 60 });
    await f2.send(started);
    const beforeMore = await basis(extra.itemID, started.segmentKey);
    assert.equal(beforeMore.status, "verified");
    const firstHour = f2.proposal(beforeMore.fields);
    const priorHour = await f2.propose(firstHour);
    await repeat.finish();
    const afterMore = await basis(extra.itemID, started.segmentKey);
    assert.deepEqual(afterMore, beforeMore);
    await f2.approve(f2.approval(firstHour, priorHour.objectID));
    assert.equal((await segment(c.itemID)).uncovered, 0);
    const later = await segment(extra.itemID);
    assert.deepEqual([later.reported, later.uncovered], [120, 60]);
    console.log(
      "PASS customer dispute blocks, subsequent acceptance and later work preserve proposed basis",
    );
    const versions = await db.query(
      "SELECT contract_version,sum(amount_minor)::int amount FROM finance_payables WHERE beneficiary=$1 GROUP BY contract_version ORDER BY contract_version",
      [a.contract.beneficiaryRef],
    );
    assert.deepEqual(versions.rows, [
      { contract_version: 1, amount: 10000 },
      { contract_version: 2, amount: 11000 },
    ]);
    console.log(
      "PASS T31 same supplier, original 100, repeat 110, adjacent halves, reverse overlap rejected",
    );
    await db.query("BEGIN");
    try {
      await assert.rejects(migration.down(adapter), { code: "23514" });
    } finally {
      await db.query("ROLLBACK");
    }
    await f.revoke();
    await assert.rejects(f.propose(one), { status: 404 });
    await (await import("../helpers/finance-storage-fixture")).restore(db);
    console.log(
      "PASS T18 independent proposals, overlapping ranges, approval, original 100 and replacement 240",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

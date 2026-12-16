import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Payload } from "payload";
import { resourceFixture, releaseFixture, at } from "./delivery-resource-fixture";
import { assemblyProvider } from "./quote-assembly-fixture";
import { observeLifecycleRace } from "./quote-lifecycle-race-fixture";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { businessTransaction } from "../../src/server/business/service";
import {
  registerCapacity,
  reserveResources,
  confirmArrangement,
  releaseResources,
  startItem,
  readArrangement,
} from "../../src/server/delivery/resources";
import { DeliveryCommitUnknown } from "../../src/server/delivery/transaction";

export async function resourceRaces(p: Payload, db: pg.Client) {
  const cases = [];
  for (let i = 0; i < 4; i++) {
    const x = await resourceFixture(p, db);
    await registerCapacity(p, x.manager, x.capacity());
    cases.push(x);
  }
  const [a, b, c, d] = cases;
  const provider = await assemblyProvider(a.f);
  await registerCapacity(p, a.admin, {
    ...a.capacity(cases.map((x) => x.f.capability.id)),
    expectedActorID: a.f.admin.id,
    subjectType: "provider",
    subjectID: provider.id,
    capacity: 2,
    poolName: "Two shared desks",
  });
  const t = Date.now() + 3600000;
  await reserveResources(p, a.manager, a.reserve(t, t + 60000));
  await reserveResources(p, b.manager, b.reserve(t + 60000, t + 120000));
  await reserveResources(p, c.manager, c.reserve(t, t + 120000));
  await assert.rejects(reserveResources(p, d.manager, d.reserve(t, t + 120000)), { status: 409 });
  for (const x of [a, b, c])
    await releaseResources(p, x.manager, { ...x.command(2), reason: "Release test hold" });
  console.log(
    "PASS DLV03 two-seat pool shared across teams counts the true peak over adjoining reservations",
  );
  for (const [index, x] of cases.entries()) {
    const startFirst = index % 2 === 0;
    const transfer = index >= 2;
    const start = Math.max(Date.now() + 6000, x.windowStart);
    const hold = await reserveResources(
      p,
      x.manager,
      x.reserve(start, start + 60000, x === d ? 1 : 3),
    );
    await releaseFixture(p, db, x, "no-prepayment", x.f.at(26));
    const ready = await confirmArrangement(p, x.manager, x.confirm(hold.revision));
    assert.equal(ready.status, "ready");
    const command = x.command(ready.revision, x.f.operator);
    const go = () => startItem(p, x.f.actor, command);
    const change = () =>
      transfer
        ? businessTransaction(p, (req) =>
            p.update({
              collection: "inquiries",
              req,
              user: x.f.admin,
              id: x.f.own.inquiry.id,
              data: { owner: x.f.other.id },
            }),
          )
        : providerCapabilityCommand(p, x.manager, {
            action: "pause",
            id: x.f.capability.id,
            operationKey: randomUUID(),
            expectedActorID: x.f.manager.id,
            teamID: x.f.team.id,
            expectedRevision: 2,
            reason: "Withdraw qualification",
          });
    const update = p.update.bind(p);
    const find = p.db.find.bind(p.db);
    let held = false;
    await db.query(
      "SELECT pg_sleep(GREATEST(0,extract(epoch from $1::timestamptz-clock_timestamp())+0.05))",
      [at(start)],
    );
    const results = await observeLifecycleRace(
      p,
      transfer ? 726281 : 726271,
      (stop) => {
        if (startFirst)
          p.db.find = (async (args: Parameters<typeof find>[0]) => {
            const value = await find(args);
            if (
              !held &&
              args.collection === "service-quote-v3-receipts" &&
              args.req?.transactionID
            ) {
              held = true;
              await stop(args.req);
            }
            return value;
          }) as typeof find;
        else
          p.update = (async (args: Parameters<typeof update>[0]) => {
            const value = await update(args);
            if (!held && args.collection === (transfer ? "inquiries" : "provider-capabilities")) {
              held = true;
              await stop(args.req!);
            }
            return value;
          }) as typeof update;
        return () => {
          p.update = update;
          p.db.find = find;
        };
      },
      startFirst ? go : change,
      startFirst ? change : go,
    );
    const writer = results[startFirst ? 1 : 0],
      starter = results[startFirst ? 0 : 1];
    if ("error" in writer) throw writer.error;
    if (startFirst) {
      if ("error" in starter) assert.ok(transfer && starter.error instanceof DeliveryCommitUnknown);
    } else {
      assert.ok("error" in starter);
      assert.equal((starter.error as { status: number }).status, transfer ? 404 : 409);
    }
    const count = await db.query(
      "SELECT id FROM delivery_resource_events WHERE item_id=$1 AND action='start'",
      [x.itemID],
    );
    assert.equal(count.rowCount, Number(startFirst));
    if (transfer) await assert.rejects(go, { status: 404 });
    else {
      if (startFirst) assert.equal((await go()).status, "in-progress");
      const current = await readArrangement(p, x.manager, x.source.caseID, x.itemID);
      assert.equal(
        current.status,
        "paused",
        "paused qualification prevents ready or continuing display",
      );
    }
    await releaseResources(p, x.manager, {
      ...x.command(ready.revision + Number(startFirst)),
      reason: "Remove affected bookings only",
    });
  }
  console.log(
    "PASS DLV03/07 observed PG waiters for qualification pause and transfer against start in both orders",
  );
}

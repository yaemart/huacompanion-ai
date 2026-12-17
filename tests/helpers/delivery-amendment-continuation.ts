import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter, MigrateDownArgs } from "@payloadcms/db-postgres";
import type pg from "pg";
import { draftAmendment } from "../../src/server/delivery/amendments";
import {
  sendAmendment,
  withdrawAmendment,
  readCustomerAmendment,
  confirmAmendment,
} from "../../src/server/delivery/amendment-confirm";
import { readCaseProgress } from "../../src/server/delivery/case-progress";
import { pauseItem, resumeItem } from "../../src/server/delivery/execution";
import { reserveResources, readArrangement } from "../../src/server/delivery/resources";
import { DeliveryCommitUnknown } from "../../src/server/delivery/transaction";
import { down } from "../../src/migrations/20261217_160000_delivery_amendment_confirm";
import { at, type resourceFixture } from "./delivery-resource-fixture";
import { databaseFingerprints } from "./database-fingerprints";

type Draft = Awaited<ReturnType<typeof draftAmendment>>;
export async function amendmentContinuation(
  p: Payload,
  db: pg.Client,
  x: Awaited<ReturnType<typeof resourceFixture>>,
  previousFingerprint: string,
  prepare: (d: Draft, previousFingerprint: string) => Promise<{ amendmentID: number }>,
) {
  const { source, f, principal, manager } = x;
  const { caseID } = source;
  const progress = () => readCaseProgress(p, manager, caseID);
  const work = (revision: number) => ({
    ...x.command(revision, f.operator),
    protocol: "delivery-execution-v1",
  });
  await pauseItem(p, f.actor, { ...work(5), reason: "PRIVATE halt" });
  const proposal = async (add = false) => {
    const current = await progress();
    const mapping = current.items
      .filter((i) => i.status !== "cancelled")
      .map((i) => ({
        itemID: i.itemID,
        lineId: i.lineId,
        expectedItemRevision: i.revision,
        expectedDecisionRevision: i.decisionRevision,
        action: i.itemID === x.itemID && !add ? "remove" : "keep",
      }));
    const extra = structuredClone(x.body.quote.lines[0]);
    extra.serviceWindow.startsAt = f.at(8);
    extra.clientLineKey = randomUUID();
    const d = await draftAmendment(p, f.actor, {
      ...source,
      expectedActorID: f.operator.id,
      protocol: "delivery-amendment-v1",
      previousFingerprint,
      operationKey: randomUUID(),
      action: "draft",
      reason: "PRIVATE continuation",
      mapping: add ? [...mapping, { action: "add", clientLineKey: extra.clientLineKey }] : mapping,
      quote: add ? { ...x.body.quote, lines: [extra] } : { expiresAt: f.at(24) },
    });
    const sent = await prepare(d, previousFingerprint);
    await sendAmendment(p, f.actor, sent);
    const read = () => readCustomerAmendment(p, principal, caseID, d.amendmentID);
    const offer = await read();
    const cmd = { ...offer.target, operationKey: randomUUID(), action: "confirm", explicit: true };
    const confirm = () => confirmAmendment(p, principal, cmd);
    const withdraw = () =>
      withdrawAmendment(p, f.actor, {
        ...sent,
        action: "withdraw",
        operationKey: randomUUID(),
        expectedRevision: 4,
        reason: "PRIVATE withdrawn",
      });
    return { d, read, offer, cmd, confirm, withdraw };
  };
  const refusal = await proposal();
  assert.deepEqual(refusal.cmd.dispositions, [
    { itemID: x.itemID, acceptCompleted: 1, cancelRemaining: 1 },
  ]);
  await assert.rejects(resumeItem(p, f.actor, work(6)), { status: 409 });
  const decline = { ...refusal.cmd, action: "decline" };
  assert.equal((await confirmAmendment(p, principal, decline)).status, "declined");
  assert.equal((await progress()).items[0].status, "paused");
  assert.equal((await progress()).effectiveFingerprint, previousFingerprint);
  const withdrawn = await proposal();
  assert.equal((await withdrawn.withdraw()).status, "withdrawn");
  await assert.rejects(withdrawn.confirm(), { status: 409 });
  assert.equal((await withdrawn.read()).canConfirm, false);
  await resumeItem(p, f.actor, work(6));
  const start = Date.now() + 3600000;
  const reserve = { ...x.reserve(start, start + 200000, 7), expiresAt: at(Date.now() + 3000) };
  await reserveResources(p, manager, reserve);
  await db.query(
    "SELECT pg_sleep(GREATEST(0,extract(epoch FROM $1::timestamptz-clock_timestamp())+0.05))",
    [reserve.expiresAt],
  );
  const expired = await proposal();
  await confirmAmendment(p, principal, { ...expired.cmd, action: "decline" });
  assert.equal((await readArrangement(p, manager, caseID, x.itemID)).status, "pending");
  assert.equal((await progress()).items[0].done, 1);
  console.log(
    "PASS declined or withdrawn change preserves earlier pause and never resurrects expired capacity",
  );
  const partial = await proposal();
  const adapter = p.db as unknown as PostgresAdapter;
  const transaction = adapter.drizzle.transaction.bind(adapter.drizzle);
  let committed = false;
  adapter.drizzle.transaction = (async (fn, options) => {
    if (committed && options?.accessMode === "read only") throw Error("No readback");
    const result = await transaction(fn as never, options);
    if (!committed && options?.accessMode === "read write") {
      committed = true;
      throw Error("Lost COMMIT response");
    }
    return result;
  }) as typeof transaction;
  try {
    await assert.rejects(partial.confirm(), DeliveryCommitUnknown);
  } finally {
    adapter.drizzle.transaction = transaction;
  }
  assert.ok(committed);
  const stable = await databaseFingerprints(db);
  assert.equal((await partial.confirm()).status, "confirmed");
  await assert.rejects(confirmAmendment(p, principal, { ...partial.cmd, action: "decline" }), {
    status: 409,
  });
  assert.deepEqual(await databaseFingerprints(db, stable), stable);
  previousFingerprint = partial.d.fingerprint;
  const after = await progress();
  assert.equal(after.effectiveFingerprint, previousFingerprint);
  assert.equal(after.items[0].done, 1);
  assert.equal(after.items[0].status, "cancelled");
  const { changeDecisionGrant } = await import("../../src/server/delivery/decision-grants");
  await changeDecisionGrant(p, manager, {
    protocol: "delivery-decision-grant-v1",
    action: "revoke",
    caseID,
    customerID: x.customer.account.id,
    expectedActorID: f.manager.id,
    operationKey: randomUUID(),
    expectedRevision: 1,
    reason: "PRIVATE revoked",
  });
  const extra = await proposal(true);
  assert.equal(extra.offer.retained?.[0].done, 1);
  assert.equal(extra.offer.previousTotalMinor, partial.offer.totalMinor);
  assert.deepEqual(extra.cmd.dispositions, []);
  assert.equal(extra.offer.canConfirm, true);
  const results = await Promise.allSettled([
    extra.confirm(),
    confirmAmendment(p, principal, { ...extra.cmd, operationKey: randomUUID() }),
  ]);
  assert.equal(results.filter((v) => v.status === "fulfilled").length, 1);
  const loser = results.find((v) => v.status === "rejected");
  assert.equal(loser?.reason.status, 409);
  assert.equal((await progress()).items.length, 5);
  const added = (await progress()).items[4];
  await reserveResources(p, manager, {
    ...x.reserve(Date.now() + 9 * 3600000, Date.now() + 10 * 3600000),
    itemID: added.itemID,
    lineId: added.lineId,
  });
  assert.equal((await readArrangement(p, manager, caseID, added.itemID)).status, "reserved");
  // Exercise the same signed predecessor chain after more additions, including a reserved sibling.
  previousFingerprint = extra.d.fingerprint;
  for (let depth = 3; depth <= 8; depth++) {
    if (depth > 3) {
      const change = await proposal(true);
      assert.equal((await change.confirm()).status, "confirmed");
      previousFingerprint = change.d.fingerprint;
    }
    if (depth !== 3 && depth !== 8) continue;
    const samples = [];
    for (let n = 0; n < 3; n++) {
      const start = performance.now();
      const result = await progress();
      samples.push(Math.round(performance.now() - start));
      assert.equal(result.effectiveFingerprint, previousFingerprint);
      assert.equal(result.items.length, depth + 2);
      assert.equal(result.items[0].done, 1);
      assert.equal(result.items[4].status, "reserved");
    }
    console.log("PERF delivery progress", { depth, items: depth + 2, ms: samples });
  }
  await db.query("BEGIN");
  try {
    await assert.rejects(
      down({ db: { execute: (q: string) => db.query(q) } } as unknown as MigrateDownArgs),
      /Preserve amendment decisions/,
    );
  } finally {
    await db.query("ROLLBACK");
  }
  console.log(
    "PASS lost commit, exact replay, rebased partial removal and addition, double submission, new booking, nonempty downgrade blocked",
  );
}

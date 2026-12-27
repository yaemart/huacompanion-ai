import assert from "node:assert/strict";
import type pg from "pg";
import type { Payload } from "payload";
import { attemptFixture } from "./finance-refund-attempts";
import { allocationFixture, allocationRace } from "./finance-allocate-fixture";
import { previewFundsUpgrade } from "../../src/server/finance/upgrade-preview";

import { randomUUID } from "node:crypto";
import { holdFixture } from "./finance-refund-holds";
import { destination } from "./finance-journey";
import { financeCommand, customerFundsCommand } from "../../src/server/finance/commands";
import { digestCommand } from "../../src/lib/finance/digest";
import { parseCustomerFunds } from "../../src/lib/finance/protocol";

async function refundOrTransfer(p: Payload, db: pg.Client, refundFirst: boolean) {
  const f = await holdFixture(p, db, "journey");
  const { a } = f;
  const { caseID, boss, independent, body, principal, x } = a.f;
  const payerCustomerID = body.expectedCustomerID;
  const base = { protocol: "finance-v1", caseID, expectedCaseRevision: await a.f.revision() };
  await financeCommand(p, boss, {
    ...base,
    action: "grant-customer",
    capability: "authorize-transfer",
    grantRevision: 3,
    targetCustomerID: payerCustomerID,
    expectedActorID: boss.id,
    operationKey: randomUUID(),
    startsAt: x.f.at(-1),
    expiresAt: x.f.at(3),
  });
  await a.grant(Number(independent.id), "transfer", 5);
  const refund = await f.prepare(70000, 0);
  const { source, installments } = await f.state();
  const target = installments.at(-1)!;
  assert.equal(target.amount, 84000n);
  const { paymentKey, allocationKey, allocationRevision, balanceRevision } =
    refund.approval.entries[0];
  const group = {
    ...base,
    termsVersion: source.version,
    termsDigest: source.digest,
    effectiveFingerprint: source.plan.effectiveFingerprint,
    payerCustomerID,
    expiresAt: x.f.at(1),
    entries: [
      {
        paymentKey,
        allocationKey,
        allocationRevision,
        balanceRevision,
        ...destination(target),
        amountMinor: 70000,
      },
    ],
  };
  const consent = {
    ...group,
    action: "authorize-transfer",
    expectedCustomerID: payerCustomerID,
    operationKey: randomUUID(),
    objectID: null,
    expectedRevision: 0,
    agree: true,
  };
  await customerFundsCommand(p, principal, consent);
  const objectID = (
    await db.query("SELECT id FROM finance_events WHERE operation_key=$1", [consent.operationKey])
  ).rows[0].id;
  const cmd = {
    ...group,
    objectID,
    expectedRevision: 1,
    action: "transfer",
    operationKey: randomUUID(),
    expectedActorID: independent.id,
    consentDigest: digestCommand(parseCustomerFunds(consent)),
  };
  await allocationFixture(p, db, false, x.f.team);
  const cursor = await previewFundsUpgrade(p, boss, 1);
  assert.ok(cursor.next);
  const move = () => a.send(cmd);
  const [win, lose] = refundFirst ? [refund.send, move] : [move, refund.send];
  const [ok, no] = await allocationRace(p)(win, lose);
  if ("error" in ok) throw ok.error;
  assert.ok("error" in no);
  assert.equal((no.error as { status: number }).status, 409);
  assert.deepEqual(await win(), ok.value);
  await assert.rejects(lose(), { status: 409 });
  await assert.rejects(previewFundsUpgrade(p, boss, 1, cursor.next), { status: 409 });
  const result = await f.state();
  const old = result.installments[0];
  assert.equal(old.retained, 30000n);
  assert.equal(result.installments[1].gap, 20000n);
  assert.equal(old.H, refundFirst ? 70000n : 0n);
  assert.equal(result.installments.at(-1)!.assigned, refundFirst ? 0n : 70000n);
  console.log("PASS T11 F20 70000 claimed once, winner", refundFirst ? "refund" : "transfer");
}
export async function runOutflowJourney(p: Payload, db: pg.Client) {
  const { resourceFixture } = await import("./delivery-resource-fixture");
  const { history } = await import("./finance-history");
  const { runFinanceJourney } = await import("./finance-journey");
  const { upgrade } = await import("./finance-storage-fixture");
  const old = await history(p, await resourceFixture(p, db, "acceptance", false));
  const main = await runFinanceJourney(p, db, async () => upgrade(db, "outflow"), true);
  const { readOperatingFacts } = await import("../../src/server/finance/operating-facts");
  const order = main.x.a;
  const reader = (await order.f.make(randomUUID())).user;
  await order.grant(Number(reader.id), "reconcile", 1);
  const handoff = await readOperatingFacts(p, reader, order.f.caseID);
  const archived = handoff.delivery.find((d) => d.itemID === main.x.itemID);
  assert.deepEqual(
    [archived?.archivedAccepted, archived?.archivedCancelled, archived?.approvedSegments],
    [180, 420, []],
  );
  assert.deepEqual(handoff.obligations, []);
  for (const refundFirst of [true, false]) await refundOrTransfer(p, db, refundFirst);
  const f = await attemptFixture(p, db, "hundred");
  const { boss, caseID, x, independent } = f.a.f;
  await allocationFixture(p, db, false, x.f.team);
  const page = () => previewFundsUpgrade(p, boss, 1);
  const prior = await page();
  assert.ok(prior.next);
  assert.equal(prior.rows[0].caseID, caseID);
  const batch = await f.approve(3000, 0);
  const part = await batch.part(0);
  const start = part.start(4);
  await f.execute(start);
  const processing = await page();
  await f.execute(part.unknown(5));
  const pending = await page();
  assert.notEqual(
    processing.rows[0].sourceDigest,
    pending.rows[0].sourceDigest,
    "unknown hold omitted from source digest",
  );
  await assert.rejects(previewFundsUpgrade(p, boss, 1, processing.next), { status: 409 });
  assert.deepEqual(await page(), pending);
  await previewFundsUpgrade(p, boss, 1, pending.next);
  const read = () => readOperatingFacts(p, independent, caseID);
  await assert.rejects(read);
  const revoke = await f.a.grant(f.executor, "reconcile", 9);
  const facts = await read();
  assert.deepEqual(
    facts.open.map((r) => [r.status, r.amountMinor]),
    [["unknown", "3000"]],
  );
  assert.deepEqual(facts.entries, []);
  assert.doesNotMatch(
    JSON.stringify(facts),
    /attemptKey|evidence|signature|payerRef|destinationRef/i,
  );
  assert.deepEqual(await read(), facts);
  const proof = await part.evidence(6);
  await f.execute(proof.record);
  assert.equal((await read()).open[0].status, "recorded");
  await f.review(proof.verify);
  const paid = await read();
  assert.deepEqual(paid.open, []);
  assert.equal(paid.entries[0].refundSource?.payee.kind, "company");
  assert.equal(paid.entries[0].refundSource?.purpose, "service");
  assert.deepEqual(
    paid.entries.map((e) => [e.purpose, e.amountMinor]),
    [["refund", "3000"]],
  );
  await revoke();
  await assert.rejects(read);
  const { recoveryFixture } = await import("./finance-outflow-recovery");
  const { verifyFinanceRestore } = await import("./finance-restore");
  const { recovery, after } = await recoveryFixture(p, db, main.x.a.f.caseID);
  await verifyFinanceRestore(db, { old, recovery }, p, after);
  console.log("PASS G2 cursor rejects changed sources, scoped P3c refund facts and revocation");
}

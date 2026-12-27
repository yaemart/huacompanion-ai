import assert from "node:assert/strict";
import type pg from "pg";
import type { Payload } from "payload";
import { amendmentFixture } from "./finance-amendment-fixture";

import { randomUUID, createHash } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import { financeStorage } from "../../src/server/finance/storage";
import { dbTime } from "../../src/server/delivery/capacity";
import { paymentGate } from "../../src/server/delivery/payment-gate";
import { validateQuoteV3Reference } from "../../src/lib/quote-v3-protocol";
import { resourceContext } from "../../src/server/delivery/resource-transaction";
import { nativeDecisions } from "../../src/server/delivery/decision-evidence";
import { progress, readCaseProgress } from "../../src/server/delivery/case-progress";
import {
  registerCapacity,
  reserveResources,
  confirmArrangement,
  startItem,
  releaseResources,
} from "../../src/server/delivery/resources";
import { recordWork } from "../../src/server/delivery/execution";
import { allocationRace, type allocationFixture } from "./finance-allocate-fixture";
import { supplementFixture } from "./finance-supplement-fixture";
import { quoteV3ReportingMetrics } from "../../src/server/reporting/quote-metrics";
import { summarize } from "../../src/lib/reporting";
import {
  financeCommand,
  customerFundsCommand,
  readFinanceReceipt,
} from "../../src/server/finance/commands";
import { correctionFixture } from "./finance-corrections-fixture";
import { digestCommand } from "../../src/lib/finance/digest";
import { parseCustomerFunds } from "../../src/lib/finance/protocol";
import { confirmQuoteV3 } from "../../src/server/customer/quote-v3-confirm";
import { readCustomerFunds } from "../../src/server/finance/read";
import { restore } from "./finance-storage-fixture";
import { databaseFingerprints } from "./database-fingerprints";

type Order = Awaited<ReturnType<typeof allocationFixture>>;

export async function providerExit(
  p: Payload,
  db: pg.Client,
  a: Order,
  itemID: number,
  amount = 180,
  replacement?: { lineId: string; row: Order["f"]["x"]["body"]["quote"]["lines"][number] },
  existingCapacity = false,
) {
  const { plan, f } = a;
  const { caseID, actor, x } = f;
  const { manager } = x;
  const { team, at } = x.f;
  const row = replacement?.row ?? x.body.quote.lines[0];
  assert.equal(row.fulfillment, "supplier");
  const target = {
    caseID,
    itemID,
    lineId: replacement?.lineId ?? plan.lines[0].lineId,
    quoteID: plan.quoteID,
    quoteRevision: plan.quoteRevision,
    contractFingerprint: plan.contractFingerprint,
  };
  const expectedCaseRevision = await f.revision();
  const cmd = (expectedItemRevision: number, user = manager) => ({
    ...target,
    expectedItemRevision,
    expectedCaseRevision,
    expectedActorID: user.id,
    protocol: "delivery-resources-v1",
    operationKey: randomUUID(),
  });
  if (!existingCapacity)
    await registerCapacity(p, manager, {
      protocol: "delivery-capacity-v1",
      teamID: team.id,
      expectedActorID: manager.id,
      operationKey: randomUUID(),
      subjectType: "provider",
      subjectID: row.responsibility.execution.id,
      capacity: 1,
      startsAt: at(-1),
      endsAt: at(26),
      evidence: "Fictional supplier agreement",
      poolName: "Fictional interpreter",
      requiredFor: [],
    });
  const start = Math.max(Date.now() + 8000, Date.parse(row.serviceWindow.startsAt));
  const startsAt = new Date(start).toISOString();
  await reserveResources(p, manager, {
    ...cmd(1),
    startsAt,
    endsAt: new Date(start + row.quantity * 3600000).toISOString(),
    expiresAt: startsAt,
    location: "Fictional meeting point",
    customerConditions: "Bring ticket",
  });
  await confirmArrangement(p, manager, {
    ...cmd(2),
    source: "written-provider",
    reference: "Fictional approval",
    validUntil: at(26),
    executor: replacement ? "Replacement interpreter" : "Supplier interpreter",
  });
  await db.query(
    "SELECT pg_sleep(greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())+0.05))",
    [startsAt],
  );
  await startItem(p, actor, cmd(3, actor));
  await recordWork(p, actor, {
    ...cmd(4, actor),
    protocol: "delivery-execution-v1",
    amount,
    unit: "minute",
    complete: !!replacement && amount === row.quantity * 60,
    performedAt: new Date().toISOString(),
    actionTaken: "Interpretation",
    evidence: "Fictional report",
    summary: "Completed interpretation",
    goal: "achieved",
  });
  if (replacement) return 5;
  await releaseResources(p, manager, { ...cmd(5), reason: "Provider cancelled remaining work" });
  const progress = await readCaseProgress(p, manager, caseID);
  const vendor = progress.items.find((i) => i.itemID === itemID)!;
  assert.deepEqual([vendor.status, vendor.remaining], ["paused", row.quantity * 60 - amount]);
  return vendor.revision;
}

type Journey = Awaited<ReturnType<typeof amendmentFixture>>;
type Balance = Awaited<ReturnType<Journey["balances"]>>;
type Part = Balance["installments"][number];
const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

function won(p: Payload, ...cases: Order["f"][]) {
  const inquiries = cases.map((c) => c.x.f.own.inquiry);
  return financeStorage(p, true, async ({ req }) => {
    const links = new Map(cases.map((c) => [c.caseID, c.x.f.own.inquiry.id]));
    const rows = await quoteV3ReportingMetrics(p, req, links, 100);
    return summarize(inquiries, [], rows).funnel.won;
  });
}

async function historical(p: Payload, db: pg.Client) {
  const { g, t, base } = await supplementFixture(p, db);
  const before = await won(p, g);
  assert.equal(before, 1);
  const approval = (
    await db.query("SELECT event_id,envelope FROM finance_term_approvals WHERE terms_id=$1", [t.id])
  ).rows[0];
  const cmd = {
    ...base,
    objectID: t.id,
    expectedRevision: t.version,
    termsVersion: t.version,
    termsDigest: t.terms_digest,
    effectiveFingerprint: g.x.quote.contractFingerprint,
    action: "sign-supplement",
    expectedCustomerID: g.body.expectedCustomerID,
    operationKey: randomUUID(),
    approvalID: approval.event_id,
    envelopeDigest: approval.envelope,
    agree: true,
  };
  const receipt = await customerFundsCommand(p, g.principal, cmd);
  assert.equal(receipt.resultCode, "recorded");
  const replay = async () => {
    assert.equal((await confirmQuoteV3(p, g.principal, g.body)).duplicate, true);
    assert.deepEqual(await customerFundsCommand(p, g.principal, cmd), receipt);
    assert.equal(await won(p, g), before);
  };
  await replay();
  const snapshot = async () =>
    digest(
      (
        await db.query(
          `SELECT to_jsonb(c),
    (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM service_quotes q WHERE q.service_case_id=c.id) quotes,
    (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM finance_terms t WHERE t.case_id=c.id) terms,
    (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.quote_id) FROM finance_term_bindings b WHERE b.quote_id=c.accepted_quote_id) bindings,
    (SELECT count(*) FROM finance_payments m WHERE m.case_id=c.id) payments FROM service_cases c WHERE c.id=$1`,
          [g.caseID],
        )
      ).rows,
    );
  return { g, before, replay, snapshot };
}

async function transfer(p: Payload, db: pg.Client, x: Journey, state: Balance, target: Part) {
  const { a } = x;
  const { caseID, principal, boss, independent, body } = a.f;
  const { at } = a.f.x.f;
  const payerCustomerID = body.expectedCustomerID;
  const base = { protocol: "finance-v1", caseID, expectedCaseRevision: await a.f.revision() };
  for (const [grantRevision, capability] of ["view-funds", "authorize-transfer"].entries()) {
    await financeCommand(p, boss, {
      ...base,
      expectedActorID: boss.id,
      targetCustomerID: payerCustomerID,
      action: "grant-customer",
      operationKey: randomUUID(),
      grantRevision,
      capability,
      startsAt: at(-1),
      expiresAt: at(3),
    });
  }
  await correctionFixture(p, db, a, a).grant(independent, a, "transfer");
  const paymentKey = randomUUID();
  const allocationKey = x.original.entries[0].sourceDetailID;
  const payment = state.payments[0];
  const entry = {
    paymentKey,
    allocationKey,
    allocationRevision: payment.details.get(allocationKey)!.revision,
    balanceRevision: payment.revision,
    ...destination(target),
    amountMinor: 70000,
  };
  const group = { ...base, ...version(state), payerCustomerID, expiresAt: at(1), entries: [entry] };
  const consent = {
    ...group,
    action: "authorize-transfer",
    expectedCustomerID: payerCustomerID,
    operationKey: randomUUID(),
    objectID: null,
    expectedRevision: 0,
    agree: true,
  };
  const sign = (cmd: unknown) => customerFundsCommand(p, principal, cmd);
  await assert.rejects(sign(consent), { status: 403 });
  await financeStorage(p, false, async ({ query }) => {
    await query(sql`INSERT INTO finance_payer_proofs(payment_key,root_id,payment_id,payer_ref,evidence_event,customer_id)
    SELECT ${paymentKey},r.id,r.payment_id,(p.command->>'payerRef')::uuid,v.event_id,${payerCustomerID}
    FROM finance_payment_roots r JOIN finance_payments p ON p.id=r.payment_id
    JOIN finance_payment_reviews v ON v.payment_id=p.id AND v.verified WHERE r.payment_id=${x.payment.objectID}`);
  });
  const signed = await sign(consent);
  assert.deepEqual(await sign(consent), signed);
  assert.equal((await x.balances()).installments.at(-1)!.assigned, 0n);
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
  await assert.rejects(a.send({ ...cmd, entries: [{ ...entry, amountMinor: 69999 }] }), {
    status: 409,
  });
  const moved = await a.send(cmd);
  assert.deepEqual(await a.send(cmd), moved);
  await assert.rejects(a.send({ ...cmd, operationKey: randomUUID() }), { status: 409 });
  return async () => {
    assert.deepEqual(
      await readFinanceReceipt(p, { kind: "customer", customer: principal }, consent.operationKey),
      signed,
    );
    assert.deepEqual(await a.send(cmd), moved);
  };
}

function version({ source }: Balance) {
  return {
    termsVersion: source.version,
    termsDigest: source.digest,
    effectiveFingerprint: source.plan.effectiveFingerprint,
  };
}
export function destination(part: Part) {
  const {
    lineId,
    sourceVersion,
    installmentID,
    lineRevision,
    installmentRevision,
    purpose,
    payee,
    beneficiary,
    currency,
  } = part;
  return {
    lineId,
    sourceVersion,
    installmentID,
    lineRevision,
    installmentRevision,
    purpose,
    payee,
    beneficiary,
    currency,
  };
}

// The signed amendment archives quantities. A separate delivery decision would
// be additional evidence for settlement, never inferred from customer pricing.
async function readHandoff(p: Payload, x: Journey, target: Part) {
  const { f, plan } = x.a;
  const { manager } = f.x;
  const lineID = plan.lines[0].lineId;
  return financeStorage(p, true, async (ctx) => {
    const scope = await resourceContext(p, ctx.req, manager, true);
    const { effective, view } = await progress(scope, manager, f.caseID);
    const archived = effective.archived.get(x.itemID);
    const original =
      await ctx.query(sql`SELECT l.definition,c.cost_version_id,c.snapshot->>'completeness' AS completeness
      FROM service_quote_catalog_links l JOIN service_quote_cost_snapshots c USING(quote_id,line_id)
      WHERE l.quote_id=${plan.quoteID} AND l.line_id=${lineID} AND l.team_id=${f.x.f.team.id}`);
    assert.equal(original.rows.length, 1);
    const row = original.rows[0];
    const from = validateQuoteV3Reference(row.definition);
    const to = effective.references.get(target.lineId);
    assert.ok(to && archived);
    assert.equal(effective.lines.get(x.itemID)?.lineId, lineID);
    assert.equal(effective.lines.get(target.itemID!)?.lineId, target.lineId);
    assert.equal(view.items.find((i) => i.itemID === x.itemID)?.status, "cancelled");
    return {
      fingerprint: effective.fingerprint,
      from: [from.subjectType, from.subjectID],
      to: [to.subjectType, to.subjectID],
      replacement: effective.replacements.get(lineID),
      archivedMinutes: [archived.accepted, archived.cancelled],
      remainingMinutes: view.items.find((i) => i.itemID === target.itemID)?.remaining,
      cost: [row.completeness, row.cost_version_id],
      decisions: (await nativeDecisions(scope, f.caseID)).size,
    };
  });
}

export async function runFinanceJourney(
  p: Payload,
  db: pg.Client,
  beforeReplay?: () => Promise<void>,
  deferRestore = false,
) {
  const old = await historical(p, db);
  const prior = await old.snapshot();
  console.log("PASS FIN03 supplemental consent and legacy confirmation replay", prior);
  const x = await amendmentFixture(p, db, 180, true, 100000, (a, id) => providerExit(p, db, a, id));
  const { a } = x;
  const { caseID, principal } = a.f;
  const original = await x.balances();
  const sibling = original.installments[1];
  assert.equal(sibling.amount, 20000n);
  assert.equal(original.installments[0].assigned, 100000n);
  const decline = await x.prepare();
  await decline.approve();
  await decline.send();
  const stale = await decline.command();
  await decline.confirm(await decline.command("decline"));
  assert.deepEqual((await x.balances()).installments, original.installments);
  const offer = await x.prepare();
  await offer.approve();
  await offer.send();
  await assert.rejects(decline.confirm(stale), { status: 409 });
  const accept = await offer.command();
  const confirmation = await offer.confirm(accept);
  const changed = await x.balances();
  const target = changed.installments.at(-1)!;
  const handoff = await readHandoff(p, x, target);
  assert.deepEqual(handoff, {
    fingerprint: changed.source.plan.effectiveFingerprint,
    from: ["provider", a.f.x.body.quote.lines[0].responsibility.execution.id],
    to: ["staff", a.f.x.f.other.id],
    replacement: target.lineId,
    archivedMinutes: [180, 420],
    remainingMinutes: 420,
    cost: ["unknown", null],
    decisions: 0,
  });
  assert.deepEqual(
    [
      changed.installments[0].retained,
      changed.installments[0].pendingReview,
      target.amount,
      target.assigned,
    ],
    [30000n, 70000n, 84000n, 0n],
  );
  assert.equal(BigInt(changed.source.plan.totalMinor) - sibling.amount, 114000n);
  const gate = (part: Part) =>
    financeStorage(p, true, async (ctx) =>
      paymentGate(
        ctx,
        {
          caseID,
          itemID: part.itemID!,
          lineId: part.lineId,
          quoteID: a.plan.quoteID,
          quoteRevision: a.plan.quoteRevision,
          contractFingerprint: a.plan.contractFingerprint,
        },
        await dbTime(ctx),
        "start",
      ),
    );
  assert.equal((await gate(target)).payment, "pending");
  const gaps = [target.gap];
  const replayTransfer = await transfer(p, db, x, changed, target);
  const moved = await x.balances();
  const due = moved.installments.at(-1)!;
  gaps.push(due.gap);
  assert.equal(moved.groups[0].verified, 100000n);
  assert.equal((await gate(target)).payment, "pending");
  console.log(
    "PASS FIN06 supplier cancellation, decline and re-sign, retained 30000, transferred 70000",
  );
  const check = await a.register(14000);
  const person = (
    await db.query("SELECT person_id FROM finance_staff_bindings WHERE staff_id=$1", [a.f.actor.id])
  ).rows[0];
  const alias = (await a.f.make(person.person_id)).user;
  await a.grant(Number(alias.id), "verify-payment", 1);
  await assert.rejects(financeCommand(p, alias, { ...check, expectedActorID: alias.id }), {
    status: 403,
  });
  assert.equal((await x.balances()).groups[0].verified, 100000n);
  assert.equal((await gate(target)).payment, "pending");
  const verified = await a.send(check);
  assert.deepEqual(await a.send(check), verified);
  const waiting = await x.balances();
  assert.equal(waiting.groups[0].unallocated, 14000n);
  assert.equal((await gate(target)).payment, "pending");
  const cmd = {
    ...(await a.command(verified, {
      ...destination(due),
      amountMinor: 14000,
      sourceDetailID: randomUUID(),
    })),
    ...version(waiting),
  };
  const before = await databaseFingerprints(db);
  await db.query(
    "ALTER TABLE finance_receipts ADD CONSTRAINT f20_fault CHECK(action<>'allocate') NOT VALID",
  );
  try {
    await assert.rejects(a.send(cmd), { status: 503 });
  } finally {
    await db.query("ALTER TABLE finance_receipts DROP CONSTRAINT f20_fault");
  }
  assert.deepEqual(await databaseFingerprints(db), before);
  assert.equal((await gate(target)).payment, "pending");
  const [first, retry] = await allocationRace(p)(
    () => a.send(cmd),
    () => a.send(cmd),
  );
  if ("error" in first) throw first.error;
  assert.deepEqual(retry, first);
  const settled = await x.balances();
  gaps.push(settled.installments.at(-1)!.gap);
  assert.deepEqual(gaps, [84000n, 14000n, 0n]);
  assert.deepEqual(settled.installments[1], sibling);
  assert.deepEqual(
    settled.installments.map((i) => i.assigned),
    [30000n, 0n, 84000n],
  );
  assert.deepEqual([settled.groups[0].unallocated, settled.groups[0].frozen], [0n, 0n]);
  assert.equal((await gate(target)).payment, "verified");
  await assert.rejects(
    financeStorage(p, true, async (ctx) => {
      const corrupt = { ...ctx, p: { ...p, secret: randomUUID() } as Payload };
      return paymentGate(
        corrupt,
        {
          caseID,
          itemID: target.itemID!,
          lineId: target.lineId,
          quoteID: a.plan.quoteID,
          quoteRevision: a.plan.quoteRevision,
          contractFingerprint: a.plan.contractFingerprint,
        },
        await dbTime(ctx),
        "start",
      );
    }),
    { status: 503 },
  );
  assert.equal((await gate(sibling)).payment, "pending");
  assert.equal((await gate(original.installments[0])).payment, "pending");
  const amounts = (
    await db.query(
      `SELECT sum(r.amount_minor)::text verified,count(*)::int n FROM finance_payment_roots r
    JOIN finance_payment_assignments s ON s.root_id=r.id WHERE s.case_id=$1`,
      [caseID],
    )
  ).rows[0];
  const newCaseVerifiedTotal = BigInt(amounts.verified);
  assert.equal(newCaseVerifiedTotal, 114000n);
  assert.equal(amounts.n, 2);
  assert.equal(settled.groups[0].verified, newCaseVerifiedTotal);
  const details = await db.query(
    `SELECT b.payment_id,d.amount_minor FROM finance_allocations d
    JOIN finance_allocation_batches b ON b.id=d.batch_id WHERE b.case_id=$1 ORDER BY b.id`,
    [caseID],
  );
  const duplicateAllocations =
    details.rows.length - new Set(details.rows.map((r) => r.payment_id)).size;
  assert.equal(duplicateAllocations, 0);
  assert.deepEqual(
    details.rows.map((r) => BigInt(r.amount_minor)),
    [100000n, 14000n],
  );
  const pairs = await db.query(
    `SELECT p.amount_minor FROM finance_transfer_pairs p JOIN finance_transfer_events e ON e.event_id=p.event_id WHERE e.case_id=$1`,
    [caseID],
  );
  assert.deepEqual(
    pairs.rows.map((r) => BigInt(r.amount_minor)),
    [70000n],
  );
  const wonDelta = (await won(p, old.g, a.f)) - old.before;
  assert.equal(wonDelta, 1);
  assert.equal(await old.snapshot(), prior);
  const denied = (err: unknown) =>
    err instanceof Error && [403, 404].includes(Reflect.get(err, "status"));
  await assert.rejects(readCustomerFunds(p, old.g.principal, caseID), denied);
  await assert.rejects(readCustomerFunds(p, principal, old.g.caseID), denied);
  const visible = await readCustomerFunds(p, principal, caseID);
  assert.doesNotMatch(
    JSON.stringify(visible),
    /merchant|providerID|payerRef|rootID|paymentID|teamID|costMinor/i,
  );
  console.log(
    "PASS FIN01/02/04/09 gaps 84000 -> 14000 -> 0; verified 114000; won +1; duplicate allocations 0",
  );
  await beforeReplay?.();
  const snapshot = await databaseFingerprints(db);
  const replay = async () => {
    await old.replay();
    assert.deepEqual(await offer.confirm(accept), confirmation);
    await replayTransfer();
    assert.deepEqual(await a.send(check), verified);
    assert.deepEqual(
      await a.send(cmd),
      await readFinanceReceipt(p, { kind: "staff", user: a.f.independent }, cmd.operationKey),
    );
    assert.equal((await won(p, old.g, a.f)) - old.before, 1);
    assert.deepEqual(await databaseFingerprints(db), snapshot);
  };
  await replay();
  if (deferRestore) return { x, target };
  const restored = await restore(db);
  assert.deepEqual(restored, snapshot);
  await replay();
  console.log(
    "PASS FIN08/10 same-key lock wait, failed receipt rollback, PG15 source and restored fingerprints",
    digest(snapshot),
    digest(restored),
  );
  console.log(
    "Pending FIN05/07/09: external refunds, remittances, commission conflicts, attribution and operating reports",
  );
  return { x, target };
}

export async function supplierJourney(
  p: Payload,
  db: pg.Client,
  repeat?: Parameters<typeof amendmentFixture>[7],
) {
  const x = await amendmentFixture(
    p,
    db,
    60,
    true,
    30000,
    (a, id) => providerExit(p, db, a, id, 60, undefined, !!repeat),
    "replacement",
    repeat,
  );
  const change = await x.prepare();
  await change.approve();
  await change.send();
  await change.confirm(await change.command());
  const state = await x.balances();
  const target = state.installments.at(-1)!;
  assert.equal(target.amount, 24000n);
  const paid = await x.a.pay(24000);
  await x.a.send({
    ...(await x.a.command(paid, {
      ...destination(target),
      amountMinor: 24000,
      sourceDetailID: randomUUID(),
    })),
    ...version(state),
  });
  await providerExit(p, db, x.a, target.itemID!, repeat ? 60 : 120, {
    lineId: target.lineId,
    row: x.next,
  });
  const finish = async () => {
    const { f, plan } = x.a;
    if (repeat)
      await recordWork(p, f.actor, {
        caseID: f.caseID,
        itemID: target.itemID!,
        lineId: target.lineId,
        quoteID: plan.quoteID,
        quoteRevision: plan.quoteRevision,
        contractFingerprint: plan.contractFingerprint,
        expectedActorID: f.actor.id,
        expectedCaseRevision: await f.revision(),
        expectedItemRevision: 5,
        protocol: "delivery-execution-v1",
        operationKey: randomUUID(),
        amount: 60,
        unit: "minute",
        complete: true,
        performedAt: new Date().toISOString(),
        actionTaken: "Interpretation",
        evidence: "Additional report",
        summary: "Second hour",
        goal: "achieved",
      });
    const handoff = await readHandoff(p, x, target);
    assert.deepEqual(handoff.archivedMinutes, [60, 120]);
    assert.equal(handoff.remainingMinutes, 0);
    assert.equal(handoff.to[0], "provider");
    assert.notEqual(handoff.to[1], handoff.from[1]);
  };
  if (!repeat) await finish();
  return { x, target, finish };
}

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
    const { amendmentFixture } = await import("../helpers/finance-amendment-fixture");
    const x = await amendmentFixture(p, db, 180, false, 60000);
    const { correctionFixture } = await import("../helpers/finance-corrections-fixture");
    const { allocationFixture } = await import("../helpers/finance-allocate-fixture");
    const origin = await allocationFixture(p, db, false, x.a.f.x.f.team);
    const cross = correctionFixture(p, db, origin, x.a);
    for (const c of [origin, x.a]) {
      await cross.grant(cross.applicant, c, "request-correction");
      await cross.grant(cross.reviewer, c, "review-correction");
    }
    const reassignment = await cross.request(origin, await origin.pay(40000), x.a);
    await cross.send(reassignment);
    const second = await cross.review(reassignment);
    const other = await x.a.command(second, x.a.part(0, 0, 40000, 2, 2));
    await x.a.send(other);
    const { customerFundsCommand, financeCommand, readFinanceReceipt } =
      await import("../../src/server/finance/commands");
    const { digestCommand } = await import("../../src/lib/finance/digest");
    const { parseCustomerFunds } = await import("../../src/lib/finance/protocol");
    const { a } = x;
    const { f } = a;
    const { caseID, principal, boss, independent } = f;
    const { at } = f.x.f;
    const payerCustomerID = f.body.expectedCustomerID;
    const offer = await x.prepare();
    await offer.approve();
    await offer.send();
    const confirmation = await offer.command();
    await offer.confirm(confirmation);
    const { source, installments } = await x.balances();
    const target = installments[1];
    assert.equal(target.assigned, 0n);
    const base = { protocol: "finance-v1", caseID, expectedCaseRevision: await f.revision() };
    for (const [grantRevision, capability] of ["view-funds", "authorize-transfer"].entries())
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
    const revokeStaff = await correctionFixture(p, db, a, a).grant(independent, a, "transfer");
    const paymentKey = randomUUID();
    const group = {
      ...base,
      termsVersion: source.version,
      termsDigest: source.digest,
      effectiveFingerprint: source.plan.effectiveFingerprint,
      payerCustomerID,
      expiresAt: at(1),
      entries: [
        {
          paymentKey,
          allocationKey: x.original.entries[0].sourceDetailID,
          allocationRevision: 3,
          balanceRevision: 3,
          sourceVersion: target.sourceVersion,
          lineId: target.lineId,
          lineRevision: 1,
          installmentID: target.installmentID,
          installmentRevision: 1,
          purpose: target.purpose,
          payee: target.payee,
          beneficiary: target.beneficiary,
          currency: target.currency,
          amountMinor: 70000,
        },
      ],
    };
    const first = group.entries[0];
    first.amountMinor = 30000;
    const secondKey = randomUUID();
    group.entries.push({
      ...first,
      paymentKey: secondKey,
      allocationRevision: second.revision + 1,
      balanceRevision: second.revision + 1,
      allocationKey: other.entries[0].sourceDetailID,
      amountMinor: 40000,
    });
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
    const { upgrade, downgradeTransfers, restore } =
      await import("../helpers/finance-storage-fixture");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { sql } = await import("@payloadcms/db-postgres");
    await upgrade(db, "transfer");
    const prove = (key: string, payment: number, id = payerCustomerID) =>
      financeStorage(p, false, async ({ query }) => {
        await query(sql`INSERT INTO finance_payer_proofs(payment_key,root_id,payment_id,payer_ref,evidence_event,customer_id)
      SELECT ${key},r.id,r.payment_id,(p.command->>'payerRef')::uuid,v.event_id,${id}
      FROM finance_payment_roots r JOIN finance_payments p ON p.id=r.payment_id
      JOIN finance_payment_reviews v ON v.payment_id=p.id AND v.verified WHERE r.payment_id=${payment}`);
      });
    await prove(paymentKey, x.payment.objectID);
    await assert.rejects(sign(consent), { status: 403 });
    await prove(secondKey, second.objectID);
    const execute = async (c: { operationKey: string; expiresAt: string }) => {
      const objectID = Number(
        (await db.query("SELECT id FROM finance_events WHERE operation_key=$1", [c.operationKey]))
          .rows[0].id,
      );
      return {
        ...group,
        expiresAt: c.expiresAt,
        objectID,
        expectedRevision: 1,
        action: "transfer",
        operationKey: randomUUID(),
        expectedActorID: independent.id,
        consentDigest: digestCommand(parseCustomerFunds(c)),
      };
    };
    const pairs = async () =>
      Number((await db.query("SELECT count(*) FROM finance_transfer_pairs")).rows[0].count);
    for (const change of [
      { amountMinor: 30001 },
      { allocationRevision: 4 },
      { balanceRevision: 4 },
      { lineRevision: 2 },
      { installmentRevision: 2 },
      { sourceVersion: 1 },
      { purpose: "deposit" },
      { purpose: "direct", payee: { kind: "provider", id: 1 } },
      { purpose: "collection", beneficiary: { kind: "provider", id: 1 } },
      { currency: "USD" },
    ]) {
      await assert.rejects(sign({ ...consent, entries: [{ ...first, ...change }] }), {
        status: 409,
      });
    }
    await assert.rejects(sign({ ...consent, agree: false }), { status: 400 });
    await assert.rejects(sign({ ...consent, expiresAt: at(-1) }), { status: 409 });
    await assert.rejects(sign({ ...consent, payerCustomerID: payerCustomerID + 1 }), {
      status: 400,
    });
    // Hold amount and purpose constant; only the new collection beneficiary differs.
    const { move } = await import("../../src/server/finance/transfer-balance");
    const state = await x.balances();
    const payeeA = { kind: "provider" as const, id: 1 };
    const collection = { purpose: "collection" as const, beneficiary: payeeA };
    Object.assign(state.installments[0], collection);
    Object.assign(state.installments[1], collection, { beneficiary: { ...payeeA, id: 2 } });
    const asCollection = parseCustomerFunds({ ...consent, entries: [{ ...first, ...collection }] });
    assert.equal(asCollection.action, "authorize-transfer");
    await assert.rejects(
      financeStorage(p, true, (ctx) => move(ctx, state, asCollection)),
      { status: 409 },
    );
    Object.assign(state.installments[1], collection);
    assert.equal(
      (await financeStorage(p, true, (ctx) => move(ctx, state, asCollection))).length,
      1,
    );
    assert.equal(await pairs(), 0);
    const expiry = (
      await db.query("SELECT clock_timestamp()+interval '2 seconds' AS t")
    ).rows[0].t.toISOString();
    const expiring = { ...consent, operationKey: randomUUID(), expiresAt: expiry };
    await sign(expiring);
    const expired = await execute(expiring);
    await db.query(
      "SELECT pg_sleep(greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())))",
      [expiry],
    );
    await assert.rejects(a.send(expired), { status: 409 });
    assert.equal(await pairs(), 0);
    const revokeConsent = { ...consent, operationKey: randomUUID() };
    await sign(revokeConsent);
    const revoked = await execute(revokeConsent);
    const revocation = {
      ...base,
      expectedCustomerID: payerCustomerID,
      objectID: revoked.objectID,
      expectedRevision: 1,
      consentDigest: revoked.consentDigest,
      action: "revoke-transfer",
      operationKey: randomUUID(),
    };
    await assert.rejects(
      sign({ ...revocation, expectedCaseRevision: base.expectedCaseRevision + 1 }),
      { status: 409 },
    );
    const { observeLifecycleRace } = await import("../helpers/quote-lifecycle-race-fixture");
    const race = async (winner: () => Promise<unknown>, loser: () => Promise<unknown>) => {
      const find = p.findByID.bind(p);
      let held = false;
      const [a, b] = await observeLifecycleRace(
        p,
        726271,
        (stop) => {
          p.findByID = (async (opts: Parameters<typeof find>[0]) => {
            const value = await find(opts);
            if (
              !held &&
              opts.req &&
              ["service-cases", "customer-accounts"].includes(opts.collection)
            ) {
              held = true;
              await stop(opts.req);
            }
            return value;
          }) as typeof find;
          return () => {
            p.findByID = find;
          };
        },
        winner,
        loser,
      );
      if ("error" in a) throw a.error;
      assert.ok("error" in b);
      assert.equal(Reflect.get(b.error as Error, "status"), 409);
      return a.value;
    };
    await race(
      () => sign(revocation),
      () => a.send(revoked),
    );
    assert.equal((await sign(revocation)).resultCode, "revoked");
    await assert.rejects(a.send(revoked), { status: 409 });
    const competing = { ...consent, operationKey: randomUUID() };
    await sign(competing);
    const stale = await execute(competing);
    const receipt = await sign(consent);
    assert.deepEqual(receipt, {
      operationKey: consent.operationKey,
      action: consent.action,
      resultCode: "recorded",
    });
    assert.deepEqual(await sign(consent), receipt);
    const cmd = await execute(consent);
    assert.equal((await x.balances()).installments[1].assigned, 0n);
    await assert.rejects(a.send({ ...cmd, entries: [first] }), { status: 409 });
    await assert.rejects(a.send({ ...cmd, entries: [...cmd.entries].reverse() }), { status: 409 });
    await db.query(
      "ALTER TABLE finance_transfer_pairs ADD CONSTRAINT abort_second CHECK(ordinal<>2) NOT VALID",
    );
    try {
      await assert.rejects(a.send(cmd), { status: 503 });
    } finally {
      await db.query("ALTER TABLE finance_transfer_pairs DROP CONSTRAINT abort_second");
    }
    assert.equal(await pairs(), 0);
    assert.equal((await x.balances()).installments[0].pendingReview, 70000n);
    await revokeStaff();
    const until = (
      await db.query("SELECT clock_timestamp()+interval '3 seconds' AS t")
    ).rows[0].t.toISOString();
    await cross.grant(independent, a, "transfer", { startsAt: at(-1), expiresAt: until });
    await db.query(`CREATE FUNCTION delay_pair() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.ordinal=2 THEN PERFORM pg_sleep(greatest(0,extract(epoch FROM '${until}'::timestamptz-clock_timestamp()))); END IF;
    RETURN NEW; END $$;
    CREATE TRIGGER delay_pair BEFORE INSERT ON finance_transfer_pairs FOR EACH ROW EXECUTE FUNCTION delay_pair()`);
    try {
      await assert.rejects(a.send(cmd));
      assert.equal(await pairs(), 0, "expired staff grant must roll back both entries");
    } finally {
      await db.query(
        "DROP TRIGGER delay_pair ON finance_transfer_pairs; DROP FUNCTION delay_pair()",
      );
    }
    await cross.grant(independent, a, "transfer", { startsAt: until, expiresAt: at(3) });
    const saved = await race(
      () => a.send(cmd),
      () =>
        sign({
          ...revocation,
          operationKey: randomUUID(),
          objectID: cmd.objectID,
          consentDigest: cmd.consentDigest,
        }),
    );
    assert.deepEqual(await a.send(cmd), saved);
    await assert.rejects(a.send({ ...cmd, operationKey: randomUUID() }), { status: 409 });
    await assert.rejects(a.send(stale), { status: 409 });
    const after = await x.balances();
    const [old, next] = after.installments;
    assert.deepEqual(
      [old.assigned, old.pendingReview, old.retained, next.assigned, next.gap],
      [30000n, 0n, 30000n, 70000n, 14000n],
    );
    assert.deepEqual(
      [after.groups[0].verified, after.groups[0].unallocated, after.groups[0].frozen],
      [100000n, 0n, 0n],
    );
    assert.equal(await pairs(), 2);
    assert.deepEqual(
      await readFinanceReceipt(p, { kind: "customer", customer: principal }, consent.operationKey),
      receipt,
    );
    assert.deepEqual(
      await readFinanceReceipt(p, { kind: "staff", user: independent }, cmd.operationKey),
      saved,
    );
    console.log("PASS FIN06 independent consent, revocation, rollback, 70000 moved and 14000 gap");
    await assert.rejects(downgradeTransfers(db), { code: "23514" });
    await restore(db);
    const y = await amendmentFixture(p, db);
    const yf = y.a.f;
    const proposal = await y.prepare();
    await proposal.approve();
    await proposal.send();
    const accept = await proposal.command();
    const t = proposal.info.review!.finance!;
    const line = t.plan.lines.at(-1)!;
    const yid = yf.body.expectedCustomerID;
    const jointKey = randomUUID();
    const joint = {
      ...consent,
      caseID: yf.caseID,
      expectedCaseRevision: await yf.revision(),
      termsVersion: t.version,
      termsDigest: t.digest,
      effectiveFingerprint: t.plan.effectiveFingerprint,
      expectedCustomerID: yid,
      payerCustomerID: yid,
      operationKey: randomUUID(),
      entries: [
        {
          ...first,
          paymentKey: jointKey,
          allocationKey: y.original.entries[0].sourceDetailID,
          sourceVersion: line.sourceVersion,
          lineId: line.lineId,
          installmentID: line.installments[0].installmentID,
          amountMinor: 70000,
        },
      ],
    };
    const combined = { ...accept, transferConsent: joint };
    await assert.rejects(proposal.confirm(combined), { status: 403 });
    assert.equal((await y.balances()).source.version, 1);
    for (const [grantRevision, capability] of ["authorize-transfer", "view-funds"].entries()) {
      await financeCommand(p, yf.boss, {
        ...base,
        caseID: yf.caseID,
        expectedCaseRevision: joint.expectedCaseRevision,
        expectedActorID: yf.boss.id,
        targetCustomerID: yid,
        action: "grant-customer",
        operationKey: randomUUID(),
        grantRevision,
        capability,
        startsAt: at(-1),
        expiresAt: at(3),
      });
      await assert.rejects(proposal.confirm(combined), { status: 403 });
    }
    await prove(jointKey, y.payment.objectID, yid);
    const confirmed = await proposal.confirm(combined);
    assert.deepEqual(await proposal.confirm(combined), confirmed);
    await assert.rejects(proposal.confirm(accept), { status: 409 });
    assert.equal((await y.balances()).installments[1].assigned, 0n);
    const yr = await readFinanceReceipt(
      p,
      { kind: "customer", customer: yf.principal },
      joint.operationKey,
    );
    assert.deepEqual(yr, {
      operationKey: joint.operationKey,
      action: "authorize-transfer",
      resultCode: "recorded",
    });
    await correctionFixture(p, db, y.a, y.a).grant(yf.independent, y.a, "transfer");
    const ready = await execute(joint);
    const applied = {
      ...ready,
      caseID: yf.caseID,
      expectedActorID: yf.independent.id,
      expectedCaseRevision: joint.expectedCaseRevision,
      payerCustomerID: yid,
      termsVersion: t.version,
      termsDigest: t.digest,
      effectiveFingerprint: t.plan.effectiveFingerprint,
      entries: joint.entries,
    };
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_adjustment_blocks(root_id,reason)
     SELECT id,'refund' FROM finance_payment_roots WHERE payment_id=${y.payment.objectID}`);
    });
    await assert.rejects(y.a.send(applied), { status: 409 });
    assert.equal(await pairs(), 2);
    // A real verified registration on this same case, paid by a different account.
    const third = await a.pay(14000);
    const thirdKey = randomUUID();
    await prove(thirdKey, third.objectID, yid);
    assert.notEqual(yid, payerCustomerID);
    await assert.rejects(
      sign({
        ...consent,
        operationKey: randomUUID(),
        entries: [{ ...first, paymentKey: thirdKey }],
      }),
      { status: 403 },
    );
    const topup = {
      ...(await a.command(third)),
      termsVersion: source.version,
      termsDigest: source.digest,
      effectiveFingerprint: source.plan.effectiveFingerprint,
      entries: [
        {
          ...a.part(0, 0, 14000, 2, 2),
          lineId: next.lineId,
          installmentID: next.installmentID,
          sourceVersion: next.sourceVersion,
        },
      ],
    };
    await a.send(topup);
    const full = await x.balances();
    assert.deepEqual([full.installments[1].gap, full.groups[0].assigned], [0n, 114000n]);
    assert.deepEqual(await a.send(cmd), saved);
    const update = await cross.request(
      a,
      { objectID: second.objectID, revision: second.revision + 2 },
      "amend",
    );
    await cross.send(update);
    const checkOrigin = async () => {
      const original = await cross.balances(origin);
      assert.equal(original.status, "known");
      assert.equal(original.payments.length, 0);
      assert.equal(original.groups[0].verified, 0n);
      assert.ok(original.installments.every((i) => i.assigned === 0n));
    };
    await checkOrigin();
    await cross.review(update);
    await checkOrigin();
    assert.equal((await x.balances()).groups[0].assigned, 114000n);
    const credits = after.payments.flatMap((p) =>
      [...p.details.values()].filter((d) => d.installmentID === next.installmentID),
    );
    assert.deepEqual(
      credits.map((d) => d.amount),
      [30000n, 40000n],
    );
    console.log(
      "PASS FIN06 foreign transfer revision with subsequent evidence change, no foreign installments",
    );
    const again = await x.prepare(false, {
      itemID: next.itemID!,
      lineId: next.lineId,
      fingerprint: source.plan.effectiveFingerprint,
      version: source.version,
    });
    await again.approve();
    await again.send();
    await again.confirm(await again.command());
    const replacement = await x.balances();
    const last = replacement.installments.at(-1)!;
    assert.equal(last.assigned, 0n);
    const [creditKey, credit] = [
      ...replacement.payments.find((p) => p.id === x.payment.objectID)!.details,
    ].find(([, d]) => d.installmentID === next.installmentID)!;
    const updated = {
      ...group,
      termsVersion: replacement.source.version,
      termsDigest: replacement.source.digest,
      effectiveFingerprint: replacement.source.plan.effectiveFingerprint,
      entries: [
        {
          ...first,
          allocationKey: creditKey,
          allocationRevision: credit.revision,
          balanceRevision: credit.revision,
          sourceVersion: last.sourceVersion,
          lineId: last.lineId,
          installmentID: last.installmentID,
        },
      ],
    };
    const reconsent = { ...consent, ...updated, operationKey: randomUUID() };
    await sign(reconsent);
    const applyAgain = { ...(await execute(reconsent)), ...updated };
    await a.send(applyAgain);
    const movedAgain = await x.balances();
    assert.deepEqual(
      movedAgain.installments.map((i) => i.assigned),
      [30000n, 54000n, 30000n],
    );
    assert.equal(movedAgain.installments[1].pendingReview, 54000n);
    await checkOrigin();
    await db.query("ALTER TABLE finance_transfer_pairs DISABLE TRIGGER finance_append");
    try {
      await db.query(
        "UPDATE finance_transfer_pairs SET amount_minor=amount_minor-1 WHERE ordinal=2",
      );
    } finally {
      await db.query("ALTER TABLE finance_transfer_pairs ENABLE TRIGGER finance_append");
    }
    await assert.rejects(x.balances(), { status: 503 });
    await assert.rejects(a.send(cmd), { status: 503 });
    console.log(
      "PASS FIN06 joint rollback, expiry, different beneficiary, refund hold and tamper rejection",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

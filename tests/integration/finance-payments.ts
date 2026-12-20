import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";

await financePreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { financeTermsFixture } = await import("../helpers/finance-terms-fixture");
    const { financeCommand, customerFundsCommand, readFinanceReceipt } =
      await import("../../src/server/finance/commands");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { sql } = await import("@payloadcms/db-postgres");
    const f = await financeTermsFixture(p, db);
    const { caseID, actor, boss, principal, independent, body, x } = f;
    const { at, team } = x.f;
    const base = { protocol: "finance-v1", caseID, expectedCaseRevision: await f.revision() };
    const fresh = { ...base, objectID: null, expectedRevision: 0 };
    const payee = { kind: "company" };
    const target = { ...base, expectedActorID: boss.id, targetCustomerID: body.expectedCustomerID };
    await financeCommand(p, boss, {
      ...target,
      action: "grant-customer",
      operationKey: randomUUID(),
      grantRevision: 0,
      capability: "submit-payment-evidence",
      startsAt: at(-1),
      expiresAt: at(3),
    });
    const money = { amountMinor: 10000, currency: "CNY", occurredAt: at(-1), payee };
    const clue = {
      ...fresh,
      ...money,
      action: "submit-payment-evidence",
      expectedCustomerID: body.expectedCustomerID,
      operationKey: randomUUID(),
      evidence: { source: "bank", reference: randomUUID(), contentDigest: "a".repeat(64) },
    };
    const submit = (cmd: unknown) => customerFundsCommand(p, principal, cmd);
    await f.denied(() => submit(clue), 404);
    const source = async (facts: object | null, customer: number | null = null, scope = caseID) => {
      const reference = randomUUID();
      const contentDigest = createHash("sha256")
        .update(JSON.stringify([reference, facts]))
        .digest("hex");
      await financeStorage(p, false, async ({ query }) => {
        await query(sql`INSERT INTO finance_payment_evidence(reference,case_id,customer_id,source,content_digest,settlement)
          VALUES(${reference},${scope},${customer},'bank',${contentDigest},${facts ? JSON.stringify(facts) : null}::jsonb)`);
      });
      return { source: "bank", reference, contentDigest };
    };
    const { upgrade, restore, downgradePayments } =
      await import("../helpers/finance-storage-fixture");
    const { digestCommand } = await import("../../src/lib/finance/digest");
    const { parseFinance } = await import("../../src/lib/finance/protocol");
    const { confirmQuoteV3 } = await import("../../src/server/customer/quote-v3-confirm");
    const { observeLifecycleRace } = await import("../helpers/quote-lifecycle-race-fixture");
    const { normalizeReference } = await import("../../src/lib/finance/reference");
    assert.equal(normalizeReference("fixture-bank", "  ab-0012  "), "AB0012");
    for (const raw of ["A--B", "ＡB-0012", "a b", "a\nb", "0012!"])
      assert.throws(() => normalizeReference("fixture-bank", raw));
    assert.throws(() => normalizeReference("unknown", "AB0012"));
    await upgrade(db, "payments");
    const photo = await source(null, body.expectedCustomerID);
    const hint = { ...clue, evidence: photo };
    const safe = await submit(hint);
    assert.deepEqual(safe, {
      action: hint.action,
      operationKey: hint.operationKey,
      resultCode: "recorded",
    });
    assert.deepEqual(await submit(hint), safe);
    assert.deepEqual(
      await readFinanceReceipt(p, { kind: "customer", customer: principal }, hint.operationKey),
      safe,
    );
    await f.denied(() => submit({ ...hint, amountMinor: 1 }));
    await f.denied(() => submit({ ...hint, expectedCustomerID: body.expectedCustomerID + 1 }), 403);
    const owner = randomUUID();
    await f.enroll(Number(actor.id), owner);
    const alias = (await f.make(owner)).user;
    const grant = async (id: number, capability: string, grantRevision: number, group = f) => {
      const personID = (
        await db.query("SELECT person_id FROM finance_staff_bindings WHERE staff_id=$1", [id])
      ).rows[0].person_id;
      return financeCommand(p, group.boss, {
        protocol: "finance-v1",
        action: "grant-staff",
        operationKey: randomUUID(),
        expectedActorID: group.boss.id,
        teamID: group.x.f.team.id,
        targetStaffID: id,
        personID,
        scopeCaseID: group.caseID,
        capability,
        payee,
        grantRevision,
        startsAt: at(-1),
        expiresAt: at(3),
      });
    };
    await grant(Number(actor.id), "register-payment", 0);
    await grant(Number(alias.id), "verify-payment", 1);
    const authority = await grant(Number(independent.id), "verify-payment", 1);
    const record = async (reference: string) => ({
      ...fresh,
      ...money,
      expectedCaseRevision: await f.revision(),
      action: "register-payment",
      expectedActorID: actor.id,
      operationKey: randomUUID(),
      channel: "fixture-bank",
      merchantAccountID: 7,
      direction: "inbound",
      payerRef: randomUUID(),
      reference,
      evidence: photo,
    });
    const register = (cmd: unknown) => financeCommand(p, actor, cmd);
    const review = (cmd: unknown) => financeCommand(p, independent, cmd);
    const status = async () =>
      (
        await db.query(`SELECT (SELECT count(*) FROM finance_payment_roots) roots,
        (SELECT count(*) FROM finance_payment_reviews) reviews,
        (SELECT count(*) FROM finance_payment_assignments) assignments,
        (SELECT count(*) FROM finance_payments) clues,
        (SELECT count(*) FROM finance_events) events,
        (SELECT count(*) FROM finance_receipts) receipts,
        (SELECT coalesce(sum(amount_minor),0) FROM finance_payment_roots) available`)
      ).rows[0];
    const pending = await record("old-0012");
    const saved = await register(pending);
    assert.deepEqual(await register(pending), saved);
    const targetFor = (cmd: typeof pending, id: number) => ({
      ...base,
      expectedCaseRevision: cmd.expectedCaseRevision,
      objectID: id,
      expectedRevision: 1,
      operationKey: randomUUID(),
      expectedActorID: independent.id,
      paymentDigest: digestCommand(parseFinance(cmd)),
    });
    const settlement = (cmd: typeof pending) => ({
      ...money,
      channel: cmd.channel,
      merchantAccountID: cmd.merchantAccountID,
      direction: cmd.direction,
      payerRef: cmd.payerRef,
      reference: cmd.reference,
    });
    const early = {
      ...targetFor(pending, saved.objectID),
      action: "verify-payment",
      evidence: await source(settlement(pending)),
    };
    await f.denied(() => review(early));
    assert.equal(BigInt((await status()).available), 0n);
    console.log("PASS FIN02 customer and staff clues before signing have no available funds");
    const signPlan = async (group: typeof f) => {
      const draft = await group.prepare(0);
      await draft.send();
      const sent = await draft.row();
      const envelope = (
        await db.query("SELECT envelope FROM finance_term_approvals WHERE terms_id=$1", [
          draft.approval.objectID,
        ])
      ).rows[0].envelope;
      await confirmQuoteV3(p, group.principal, {
        ...group.body,
        quote: draft.quote,
        key: randomUUID(),
        confirmationVersion: 3,
        agree: true,
        expectedQuoteUpdatedAt: sent.updated_at.toISOString(),
        expectedQuoteFingerprint: sent.contract_fingerprint,
        jointDigest: draft.approval.jointDigest,
        envelopeDigest: envelope,
      });
    };
    await signPlan(f);
    await f.denied(async () => review({ ...early, expectedCaseRevision: await f.revision() }));
    const attempt = await record("ab-0012");
    const registered = await register(attempt);
    const first = targetFor(attempt, registered.objectID);
    await f.denied(() => review({ ...first, action: "verify-payment", evidence: photo }));
    const reject = { ...first, action: "reject-payment", reason: "Fictional evidence missing" };
    const rejection = await review(reject);
    assert.equal(rejection.resultCode, "rejected");
    assert.deepEqual(await review(reject), rejection);
    const retry = {
      ...attempt,
      reference: " AB0012 ",
      operationKey: randomUUID(),
      evidence: await source(null),
    };
    const next = await register(retry);
    const credit = { ...settlement(retry), reference: "Ab-0012" };
    const check = {
      ...targetFor(retry, next.objectID),
      action: "verify-payment",
      evidence: await source(credit),
    };
    const blind = async (user: typeof actor, objectID: number) => {
      const before = await status();
      for (const intent of [check, reject]) {
        for (const id of [objectID, 2147483647]) {
          for (const revision of [check.expectedCaseRevision, check.expectedCaseRevision + 1]) {
            await assert.rejects(
              financeCommand(p, user, {
                ...intent,
                operationKey: randomUUID(),
                expectedActorID: user.id,
                expectedCaseRevision: revision,
                objectID: id,
              }),
              { status: 404, message: "资金记录不可用" },
            );
          }
        }
      }
      assert.deepEqual(await status(), before);
    };
    await blind(x.f.actors.get(x.f.other.id)!, next.objectID);
    const unassigned = (await f.make(randomUUID())).user;
    await blind(unassigned, next.objectID);
    // Issue an independent provider-only grant through a second roster authority.
    const provider = (await db.query("SELECT id FROM providers ORDER BY id LIMIT 1")).rows[0].id;
    const admin = await p.create({
      collection: "staff",
      user: f.admin,
      data: {
        name: "Fictional provider authority",
        email: randomUUID() + "@example.invalid",
        password: x.f.password,
        role: "admin",
        team: team.id,
        active: true,
      },
    });
    const authorityUser = await x.f.refresh(admin);
    const authorityPerson = randomUUID(),
      roster = randomUUID();
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_roster(staff_id,person_id,roster_ref,team_id,authority,provider_id)
        VALUES(${admin.id},${authorityPerson},${roster},${team.id},true,${provider})`);
      await query(sql`INSERT INTO finance_staff_bindings(staff_id,person_id,roster_ref,bound_by_id)
        VALUES(${admin.id},${authorityPerson},${roster},${boss.id})`);
    });
    const providerReviewer = (
      await db.query("SELECT person_id FROM finance_staff_bindings WHERE staff_id=$1", [
        unassigned.id,
      ])
    ).rows[0];
    await financeCommand(p, authorityUser, {
      protocol: "finance-v1",
      action: "grant-staff",
      operationKey: randomUUID(),
      expectedActorID: admin.id,
      targetStaffID: unassigned.id,
      personID: providerReviewer.person_id,
      grantRevision: 1,
      teamID: team.id,
      scopeCaseID: caseID,
      capability: "verify-payment",
      payee: { kind: "provider", id: provider },
      startsAt: at(-1),
      expiresAt: at(3),
    });
    await blind(unassigned, next.objectID);
    console.log(
      "PASS FIN01 no object or revision disclosure to operations, unassigned finance or wrong-payee finance",
    );
    await f.denied(() => financeCommand(p, alias, { ...check, expectedActorID: alias.id }), 403);
    // A scoped verifier must still be independent after a role change and new login.
    const promoted = await p.update({
      collection: "staff",
      user: f.admin,
      id: alias.id,
      data: { role: "admin", additionalRoles: ["finance"] },
    });
    const relogged = await x.f.refresh(promoted);
    const selfReviewBefore = await status();
    for (const intent of [check, { ...reject, ...targetFor(retry, next.objectID) }]) {
      await f.denied(
        () =>
          financeCommand(p, relogged, {
            ...intent,
            operationKey: randomUUID(),
            expectedActorID: relogged.id,
          }),
        403,
      );
    }
    assert.deepEqual(await status(), selfReviewBefore);
    console.log(
      "PASS FIN01 same-person admin with finance role cannot verify or reject after re-login",
    );
    await f.denied(() => review({ ...check, expectedRevision: 2 }));
    await f.denied(() => review({ ...check, paymentDigest: "b".repeat(64) }));
    await f.denied(() => review({ ...check, caseID: x.f.foreignCase.c.id }), 404);
    for (const change of [
      { currency: "USD" },
      { amountMinor: 1 },
      { merchantAccountID: 8 },
      { direction: "outbound" },
      { payerRef: randomUUID() },
      { occurredAt: at(-2) },
      { payee: { kind: "provider", id: 1 } },
      { reference: "ZZ0012" },
      { channel: "other" },
    ]) {
      const evidence = await source({ ...credit, ...change });
      await f.denied(() => review({ ...check, evidence }));
    }
    for (const input of [{ channel: "unknown" }, { reference: "?" }]) {
      const candidate = { ...(await record("xyz-1234")), ...input };
      const added = await register(candidate);
      await f.denied(() => review({ ...check, ...targetFor(candidate, added.objectID) }));
    }
    assert.equal(BigInt((await status()).available), 0n);
    // A second authorized team may have a pending report, never the same verified principal.
    const g = await financeTermsFixture(p, db);
    assert.notEqual(g.x.f.team.id, team.id);
    await signPlan(g);
    await g.enroll(Number(g.actor.id), randomUUID());
    await grant(Number(g.actor.id), "register-payment", 0, g);
    await grant(Number(g.independent.id), "verify-payment", 1, g);
    const rival = {
      ...retry,
      caseID: g.caseID,
      expectedCaseRevision: await g.revision(),
      expectedActorID: g.actor.id,
      operationKey: randomUUID(),
      evidence: await source(null, null, g.caseID),
    };
    const competing = await financeCommand(p, g.actor, rival);
    const cross = {
      ...targetFor(rival, competing.objectID),
      caseID: g.caseID,
      expectedActorID: g.independent.id,
      action: "verify-payment",
      evidence: await source(credit, null, g.caseID),
    };
    const competingReview = () => financeCommand(p, g.independent, cross);
    await g.denied(
      () => financeCommand(p, g.independent, { ...cross, evidence: check.evidence }),
      404,
    );
    const snapshot = await status();
    await db.query(
      "ALTER TABLE finance_receipts ADD CONSTRAINT audit_failure CHECK(action<>'verify-payment') NOT VALID",
    );
    try {
      await f.denied(() => review(check), 503);
    } finally {
      await db.query("ALTER TABLE finance_receipts DROP CONSTRAINT audit_failure");
    }
    assert.deepEqual(await status(), snapshot);
    await db.query(
      "ALTER TABLE finance_payment_assignments ADD CONSTRAINT injected_failure CHECK(false) NOT VALID",
    );
    try {
      await f.denied(() => review(check), 503);
    } finally {
      await db.query("ALTER TABLE finance_payment_assignments DROP CONSTRAINT injected_failure");
    }
    assert.deepEqual(await status(), snapshot);
    const race = async (a: () => Promise<unknown>, b: () => Promise<unknown>) => {
      const find = p.findByID.bind(p);
      let held = false;
      return observeLifecycleRace(
        p,
        726271,
        (stop) => {
          p.findByID = (async (opts: Parameters<typeof find>[0]) => {
            const value = await find(opts);
            if (!held && opts.collection === "service-cases") {
              held = true;
              await stop(opts.req!);
            }
            return value;
          }) as typeof find;
          return () => {
            p.findByID = find;
          };
        },
        a,
        b,
      );
    };
    const [winner, duplicate] = await race(() => review(check), competingReview);
    if ("error" in winner) throw winner.error;
    assert.ok(
      "error" in duplicate &&
        duplicate.error instanceof Error &&
        Reflect.get(duplicate.error, "status") === 409,
    );
    assert.equal(duplicate.error.message, "资金版本或原键不一致");
    await f.denied(() => review({ ...check, operationKey: randomUUID() }));
    await g.denied(competingReview);
    assert.deepEqual(await review(check), winner.value);
    assert.deepEqual(await register(retry), next);
    assert.equal(
      (await db.query("SELECT previous_id FROM finance_payments WHERE id=$1", [next.objectID]))
        .rows[0].previous_id,
      registered.objectID,
    );
    console.log(
      "PASS FIN02 two authorized teams, one normalized transaction, generic conflict, late audit failure rollback",
    );
    assert.deepEqual(
      await readFinanceReceipt(p, { kind: "staff", user: independent }, check.operationKey),
      winner.value,
    );
    assert.equal((await status()).roots, "1");
    assert.equal((await status()).assignments, "1");
    assert.equal(BigInt((await status()).available), 10000n);
    await f.denied(() => register({ ...retry, operationKey: randomUUID(), reference: "AB-0012" }));
    const second = await record("cd-0012");
    const last = await register(second);
    const other = {
      ...targetFor(second, last.objectID),
      action: "verify-payment",
      evidence: await source(settlement(second)),
    };
    const [bad, good] = await race(
      () => review({ ...other, evidence: photo, operationKey: randomUUID() }),
      () => review(other),
    );
    assert.ok(
      "error" in bad && bad.error instanceof Error && Reflect.get(bad.error, "status") === 409,
    );
    if ("error" in good) throw good.error;
    assert.equal((await status()).roots, "2");
    console.log(
      "PASS FIN01/02 independent person, evidence mismatch, rejection, supplement, concurrent keys and rollback",
    );
    await restore(db);
    await db.query("ALTER TABLE finance_payment_roots DISABLE TRIGGER finance_append");
    try {
      await db.query(
        "UPDATE finance_payment_roots SET amount_minor=amount_minor+1 WHERE payment_id=$1",
        [last.objectID],
      );
    } finally {
      await db.query("ALTER TABLE finance_payment_roots ENABLE TRIGGER finance_append");
    }
    await f.denied(() => review(other), 503);
    const personID = (
      await db.query("SELECT person_id FROM finance_staff_bindings WHERE staff_id=$1", [
        independent.id,
      ])
    ).rows[0].person_id;
    await financeCommand(p, boss, {
      protocol: "finance-v1",
      action: "revoke-staff",
      operationKey: randomUUID(),
      expectedActorID: boss.id,
      targetStaffID: independent.id,
      personID,
      grantRevision: 2,
      grantID: authority.objectID,
      reason: "Fictional withdrawal",
    });
    await f.denied(() => review(check), 404);
    await db.query("BEGIN");
    try {
      await assert.rejects(downgradePayments(db), /Preserve finance payments/);
    } finally {
      await db.query("ROLLBACK");
    }
    await db.query("ALTER TABLE finance_payments DISABLE TRIGGER finance_append");
    try {
      await db.query("UPDATE finance_payments SET normalized='FAKE0000' WHERE id=$1", [
        next.objectID,
      ]);
    } finally {
      await db.query("ALTER TABLE finance_payments ENABLE TRIGGER finance_append");
    }
    await f.denied(() => register(retry), 503);
    console.log("PASS FIN02 grant revocation, signed replay, populated upgrade and restore");
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

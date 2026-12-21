import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
    const { confirmQuoteV3 } = await import("../../src/server/customer/quote-v3-confirm");
    const { upgrade, restore, downgradeConfirm } =
      await import("../helpers/finance-storage-fixture");
    const { financeCommand, customerFundsCommand, readFinanceReceipt } =
      await import("../../src/server/finance/commands");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { quoteV3ReportingMetrics } = await import("../../src/server/reporting/quote-metrics");
    const { summarize } = await import("../../src/lib/reporting");
    const { itemizeConfirmedQuote } = await import("../../src/server/delivery/itemize");
    const f = await financeTermsFixture(p, db);
    const old = await f.prepare(0);
    await old.send();
    const prior = await old.row();
    const fresh = await f.prepare(1);
    const oldApproval = await db.query(
      "SELECT envelope FROM finance_term_approvals WHERE terms_id=$1",
      [old.approval.objectID],
    );
    await f.denied(() =>
      confirmQuoteV3(p, f.principal, {
        ...f.body,
        key: randomUUID(),
        quote: old.quote,
        expectedQuoteUpdatedAt: prior.updated_at.toISOString(),
        expectedQuoteFingerprint: prior.contract_fingerprint,
        confirmationVersion: 3,
        agree: true,
        jointDigest: old.approval.jointDigest,
        envelopeDigest: oldApproval.rows[0].envelope,
      }),
    );
    await upgrade(db, "confirm");
    await fresh.send();
    const sent = await fresh.row();
    const request = {
      ...f.body,
      key: randomUUID(),
      quote: fresh.quote,
      expectedQuoteUpdatedAt: sent.updated_at.toISOString(),
      expectedQuoteFingerprint: sent.contract_fingerprint,
    };
    const submit = (input: unknown) => confirmQuoteV3(p, f.principal, input);
    await f.denied(() => submit(request));
    const info = (
      await db.query("SELECT * FROM finance_term_approvals WHERE terms_id=$1", [
        fresh.approval.objectID,
      ])
    ).rows[0];
    const joint = {
      ...request,
      confirmationVersion: 3,
      jointDigest: fresh.approval.jointDigest,
      envelopeDigest: info.envelope,
      agree: true,
    };
    await f.denied(() => submit({ ...joint, envelopeDigest: "b".repeat(64) }));
    await f.denied(() => submit({ ...joint, agree: false }), 400);
    await f.denied(
      () => submit({ ...joint, expectedCustomerID: request.expectedCustomerID + 1 }),
      403,
    );
    const counts = async () =>
      (
        await db.query(`SELECT
      (SELECT count(*) FROM service_events WHERE action='confirm') confirmations,
      (SELECT count(*) FROM finance_term_bindings) bindings,
      (SELECT count(*) FROM finance_receipts) receipts,
      (SELECT count(*) FROM service_quote_v3_receipts) quote_receipts`)
      ).rows[0];
    const fault = async (run: () => Promise<unknown>) => {
      const before = await counts();
      await db.query(
        "ALTER TABLE finance_term_bindings ADD CONSTRAINT injected_failure CHECK(false) NOT VALID",
      );
      try {
        await f.denied(run, 503);
      } finally {
        await db.query("ALTER TABLE finance_term_bindings DROP CONSTRAINT injected_failure");
      }
      assert.deepEqual(await counts(), before);
    };
    await fault(() => submit(joint));
    assert.equal((await fresh.row()).status, "sent");
    const { observeLifecycleRace } = await import("../helpers/quote-lifecycle-race-fixture");
    const race = async (first: () => Promise<unknown>, second: () => Promise<unknown>) => {
      const update = p.db.updateOne.bind(p.db);
      let held = false;
      return observeLifecycleRace(
        p,
        726271,
        (stop) => {
          p.db.updateOne = (async (args: Parameters<typeof update>[0]) => {
            const value = await update(args);
            if (!held && args.collection === "service-quotes") {
              held = true;
              await stop(args.req!);
            }
            return value;
          }) as typeof update;
          return () => {
            p.db.updateOne = update;
          };
        },
        first,
        second,
      );
    };
    const [won, lost] = await race(
      () => submit(joint),
      () => submit({ ...joint, key: randomUUID() }),
    );
    if ("error" in won) throw won.error;
    assert.ok(
      "error" in lost && lost.error instanceof Error && Reflect.get(lost.error, "status") === 409,
    );
    const binding = (
      await db.query("SELECT * FROM finance_term_bindings WHERE quote_id=$1", [fresh.quote])
    ).rows[0];
    const winner = { ...joint, key: binding.operation_key };
    assert.equal((await submit(winner)).duplicate, true);
    await f.denied(() => submit({ ...request, key: winner.key }));
    await f.denied(() => submit({ ...winner, jointDigest: "c".repeat(64) }));
    assert.equal(Number((await counts()).bindings), 1);
    const itemize = async (
      g: typeof f,
      q: { id: number; revision: number; contractFingerprint: string },
    ) =>
      itemizeConfirmedQuote(p, g.actor, {
        protocol: "delivery-itemize-v1",
        caseID: g.caseID,
        quoteID: q.id,
        quoteRevision: q.revision,
        contractFingerprint: q.contractFingerprint,
        expectedActorID: g.actor.id,
        expectedCaseRevision: await g.revision(),
        operationKey: randomUUID(),
      });
    assert.ok(
      await itemize(f, {
        id: fresh.quote,
        revision: Number(sent.revision),
        contractFingerprint: sent.contract_fingerprint,
      }),
    );
    console.log("PASS FIN03 joint confirmation rollback, two tabs, replay and itemization");

    const g = await financeTermsFixture(p, db);
    const { x, body, caseID, principal, boss, independent } = g;
    const q = x.quote;
    const metrics = () =>
      financeStorage(p, true, async ({ req }) => {
        const inquiry = x.f.own.inquiry;
        const rows = await quoteV3ReportingMetrics(p, req, new Map([[caseID, inquiry.id]]), 100);
        return { rows, funnel: summarize([inquiry], [], rows).funnel };
      });
    const before = await metrics();
    assert.equal(before.funnel.won, 1);
    assert.ok(await itemize(g, q));
    const terms = {
      protocol: "finance-terms-v1",
      caseID,
      quoteID: q.id,
      quoteRevision: q.revision,
      contractFingerprint: q.contractFingerprint,
      effectiveFingerprint: q.contractFingerprint,
      currency: q.currency,
      totalMinor: q.totalMinor,
      lines: g.lines.map(({ clientLineKey, ...row }, i) => {
        assert.equal(clientLineKey, x.body.quote.lines[i].clientLineKey);
        return { ...row, sourceVersion: q.revision, lineId: q.lines[i].lineId };
      }),
    };
    const base = { protocol: "finance-v1", caseID, expectedCaseRevision: await g.revision() };
    const proposal = {
      ...base,
      action: "submit-terms",
      expectedActorID: boss.id,
      objectID: null,
      expectedRevision: 0,
      operationKey: randomUUID(),
      previousVersion: 0,
      expiresAt: x.f.at(1),
      terms,
    };
    const propose = (cmd: unknown) => financeCommand(p, boss, cmd);
    const changed = structuredClone(terms);
    changed.totalMinor++;
    changed.lines[0].amountMinor++;
    changed.lines[0].installments[0].amountMinor++;
    await g.denied(() => propose({ ...proposal, terms: changed }));
    await g.denied(() => propose({ ...proposal, expiresAt: x.f.at(-1) }));
    const approve = async (previousVersion: number, plan: unknown = terms) => {
      const cmd = { ...proposal, terms: plan, operationKey: randomUUID(), previousVersion };
      const saved = await propose(cmd);
      assert.deepEqual(await propose(cmd), saved);
      assert.deepEqual(
        await readFinanceReceipt(p, { kind: "staff", user: boss }, cmd.operationKey),
        saved,
      );
      const t = (await db.query("SELECT * FROM finance_terms WHERE id=$1", [saved.objectID]))
        .rows[0];
      const target = {
        ...base,
        objectID: t.id,
        expectedRevision: t.version,
        termsVersion: t.version,
        termsDigest: t.terms_digest,
        effectiveFingerprint: q.contractFingerprint,
      };
      await financeCommand(p, independent, {
        ...target,
        action: "approve-terms",
        expectedActorID: independent.id,
        operationKey: randomUUID(),
        jointDigest: t.joint_digest,
      });
      const a = (await db.query("SELECT * FROM finance_term_approvals WHERE terms_id=$1", [t.id]))
        .rows[0];
      return {
        ...target,
        action: "sign-supplement",
        expectedCustomerID: body.expectedCustomerID,
        operationKey: randomUUID(),
        approvalID: a.event_id,
        envelopeDigest: a.envelope,
        agree: true,
      };
    };
    const sign = (cmd: unknown) => customerFundsCommand(p, principal, cmd);
    // Delay the customer event after the historical read, before binding the consent.
    // A sequence is observable after rollback, so early rejection cannot pass this test.
    await db.query(`CREATE SEQUENCE fixture_crossed;
      CREATE FUNCTION fixture_delay() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM pg_sleep_until((SELECT (plan->'lines'->0->'installments'->0->'deadline'->>'at')::timestamptz
          FROM finance_terms WHERE id=NEW.object_id));
        PERFORM nextval('fixture_crossed');
        RETURN NEW;
      END $$;
      CREATE TRIGGER fixture_delay BEFORE INSERT ON finance_receipts
      FOR EACH ROW WHEN (NEW.action='sign-supplement') EXECUTE FUNCTION fixture_delay()`);
    const at = (
      await db.query("SELECT clock_timestamp()+interval '8 seconds' deadline")
    ).rows[0].deadline.toISOString();
    const timed = structuredClone(terms);
    Object.assign(timed.lines[0].installments[0], { deadline: { at } });
    const delayed = await approve(0, timed);
    const snapshot = await counts();
    try {
      await g.denied(() => sign(delayed));
      assert.equal(
        (await db.query("SELECT is_called FROM fixture_crossed")).rows[0].is_called,
        true,
      );
      assert.deepEqual(await counts(), snapshot);
    } finally {
      await db.query(
        "DROP TRIGGER fixture_delay ON finance_receipts; DROP FUNCTION fixture_delay(); DROP SEQUENCE fixture_crossed",
      );
    }
    console.log("PASS FIN03 crossing the fixed deadline rolls back both receipts and consent");
    const proposalKey = (
      await db.query(
        "SELECT operation_key FROM finance_events WHERE staff_id=$1 AND action='submit-terms' ORDER BY id DESC LIMIT 1",
        [boss.id],
      )
    ).rows[0].operation_key;
    await g.denied(
      () =>
        financeCommand(p, boss, {
          ...base,
          action: "grant-customer",
          expectedActorID: boss.id,
          targetCustomerID: body.expectedCustomerID,
          operationKey: proposalKey,
          grantRevision: 0,
          capability: "view-funds",
          startsAt: x.f.at(-1),
          expiresAt: x.f.at(2),
        }),
      409,
    );
    const stale = await approve(1);
    const current = await approve(2);
    await g.denied(() => sign(stale));
    await g.denied(() => sign({ ...current, agree: false }), 400);
    await g.denied(() => sign({ ...current, approvalID: stale.approvalID }));
    await g.denied(() => sign({ ...current, expectedCustomerID: f.body.expectedCustomerID }), 403);
    await g.denied(
      () =>
        customerFundsCommand(p, f.principal, {
          ...current,
          expectedCustomerID: f.body.expectedCustomerID,
        }),
      404,
    );
    const { businessCustomer, businessGrant } =
      await import("../helpers/customer-business-fixture");
    const { authenticateQuoteV3Customer } = await import("../../src/server/customer/quote-v3-auth");
    const viewer = await businessCustomer(p);
    await businessGrant(p, g.admin, viewer.account.id, "service-case", caseID, "view");
    const readOnly = await authenticateQuoteV3Customer(
      p,
      new Headers({ cookie: "hua-customer=" + viewer.token }),
    );
    await g.denied(
      () =>
        customerFundsCommand(p, readOnly, {
          ...current,
          expectedCustomerID: viewer.account.id,
        }),
      404,
    );
    const { mock } = await import("node:test");
    mock.timers.enable({ apis: ["Date"], now: Date.parse(proposal.expiresAt) });
    try {
      await g.denied(() => sign(current));
    } finally {
      mock.timers.reset();
    }
    // Materialize an ordinary pause and its resume as two revisions of the same item.
    const { sql } = await import("@payloadcms/db-postgres");
    const phase = async (revision: number, value: string, reservation?: number) =>
      financeStorage(p, false, async ({ query }) => {
        const { rows } =
          await query(sql`WITH row AS (SELECT nextval('delivery_arrangements_id_seq') AS id)
        INSERT INTO delivery_arrangements
          (id,item_id,revision,reservation_id,phase,starts_at,ends_at,expires_at,recorded_at,capability_id,details)
        SELECT row.id,i.id,${revision},coalesce(${reservation ?? null}::integer,row.id),${value},
          now(),now()+interval '1 hour',now()+interval '1 hour',now(),(SELECT min(id) FROM provider_capabilities),'{}'::jsonb
          FROM row CROSS JOIN delivery_items i WHERE i.service_case_id=${caseID} ORDER BY i.id LIMIT 1 RETURNING id`);
        return Number(rows[0].id);
      });
    const reservation = await phase(2, "reserved");
    await phase(3, "confirmed", reservation);
    await phase(4, "paused", reservation);
    await g.denied(() => sign(current));
    await phase(5, "pending", reservation);
    console.log("PASS FIN03 ordinary delivery pause blocks signing until resumed");
    await fault(() => sign(current));
    const result = await sign(current);
    assert.deepEqual(result, {
      action: "sign-supplement",
      operationKey: current.operationKey,
      resultCode: "recorded",
    });
    assert.deepEqual(await sign(current), result);
    assert.deepEqual(
      await readFinanceReceipt(p, { kind: "customer", customer: principal }, current.operationKey),
      result,
    );
    await g.denied(() => sign({ ...current, operationKey: randomUUID() }));
    await g.denied(() => propose({ ...proposal, operationKey: randomUUID(), previousVersion: 3 }));
    assert.deepEqual(await metrics(), before);
    assert.equal((await confirmQuoteV3(p, principal, body)).duplicate, true);
    assert.equal(Number((await counts()).bindings), 2);
    await db.query("BEGIN");
    try {
      await assert.rejects(downgradeConfirm(db), /Preserve finance confirmations/);
    } finally {
      await db.query("ROLLBACK");
    }
    await restore(db);
    await db.query("ALTER TABLE finance_term_bindings DISABLE TRIGGER finance_append");
    try {
      await db.query(
        "UPDATE finance_term_bindings SET signature=repeat('0',64) WHERE quote_id=$1",
        [fresh.quote],
      );
    } finally {
      await db.query("ALTER TABLE finance_term_bindings ENABLE TRIGGER finance_append");
    }
    await f.denied(() => submit(winner), 503);
    const other = await financeTermsFixture(p, db);
    const plan = await other.prepare(0);
    await plan.send();
    const row = await plan.row();
    const agreement = {
      ...joint,
      quote: plan.quote,
      expectedCustomerID: other.body.expectedCustomerID,
      key: randomUUID(),
      expectedQuoteUpdatedAt: row.updated_at.toISOString(),
      expectedQuoteFingerprint: row.contract_fingerprint,
      jointDigest: plan.approval.jointDigest,
      envelopeDigest: (
        await db.query("SELECT envelope FROM finance_term_approvals WHERE terms_id=$1", [
          plan.approval.objectID,
        ])
      ).rows[0].envelope,
    };
    const [staleTab, freshTab] = await race(
      () =>
        confirmQuoteV3(p, other.principal, {
          ...agreement,
          key: randomUUID(),
          jointDigest: joint.jointDigest,
        }),
      () => confirmQuoteV3(p, other.principal, agreement),
    );
    assert.ok(
      "error" in staleTab &&
        staleTab.error instanceof Error &&
        Reflect.get(staleTab.error, "status") === 409,
    );
    if ("error" in freshTab) throw freshTab.error;
    assert.equal(Number((await counts()).bindings), 3);
    console.log(
      "PASS FIN03 observed PG contention, invalid first tab rollback, tampered signature refusal",
    );
    console.log(
      "PASS FIN03 historical itemization, supplemental version, scope, atomic rollback, original receipt, B15 unchanged and restore",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

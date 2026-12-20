import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";

await financePreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  assert.equal(
    (await db.query("SELECT to_regclass('public.finance_terms') terms")).rows[0].terms,
    "finance_terms",
    "FIN03 missing immutable payment plan",
  );
  const { getPayload, handleEndpoints } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { quoteConfirmFixture } = await import("../helpers/quote-confirm-fixture");
    const { upgrade, restore, downgradeTerms } = await import("../helpers/finance-storage-fixture");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { financeCommand, readFinanceReceipt } =
      await import("../../src/server/finance/commands");
    const { authenticateNativeStaff } = await import("../../src/server/crm/access");
    const { quoteV3Action } = await import("../../src/server/business/quote-v3-service");
    const { confirmQuoteV3 } = await import("../../src/server/customer/quote-v3-confirm");
    const { canOfferCustomerQuote } = await import("../../src/server/customer/quote-v3-references");
    const { assertLegacyCaseWritable } =
      await import("../../src/server/business/quote-v3-legacy-guard");
    const { sql } = await import("@payloadcms/db-postgres");
    const { x, principal, body } = await quoteConfirmFixture(p, false, true);
    const { admin, team, manager, at, password, actor } = x.f;
    const caseID = x.saved.case;
    const revision = async () =>
      (await p.findByID({ collection: "service-cases", id: caseID })).revision;
    const status = (n: number) => (e: unknown) =>
      e instanceof Error && Reflect.get(e, "status") === n;
    const snapshot = async () =>
      (
        await db.query(`SELECT (SELECT count(*) FROM service_quotes) quotes,
      (SELECT count(*) FROM service_events) events,(SELECT count(*) FROM finance_terms) plans,
      (SELECT count(*) FROM finance_events) approvals,(SELECT count(*) FROM finance_receipts) receipts,
      (SELECT count(*) FROM service_quote_v3_receipts) operations`)
      ).rows[0];
    const denied = async (call: () => Promise<unknown>, code = 409) => {
      const before = await snapshot();
      await assert.rejects(call(), status(code));
      assert.deepEqual(await snapshot(), before);
    };
    await upgrade(db, "terms");
    const boss = x.f.actors.get(admin.id)!;
    const roster = randomUUID();
    const reviewer = randomUUID();
    const enroll = async (id: number, person: string) => {
      await financeStorage(p, false, async ({ query }) => {
        await query(sql`INSERT INTO finance_roster(staff_id,person_id,roster_ref,team_id,authority)
          VALUES(${id},${person},${roster},${team.id},${id === admin.id})`);
        await query(sql`INSERT INTO finance_staff_bindings(staff_id,person_id,roster_ref,bound_by_id)
          VALUES(${id},${person},${roster},${id === admin.id ? manager.id : admin.id})`);
      });
    };
    await enroll(admin.id, randomUUID());
    await enroll(manager.id, reviewer);
    const make = async (personID: string) => {
      const employee = await p.create({
        collection: "staff",
        user: admin,
        data: {
          name: "Fictional approver",
          role: "manager",
          additionalRoles: ["finance"],
          team: team.id,
          password,
          email: randomUUID() + "@example.invalid",
          active: true,
        },
      });
      const res = await handleEndpoints({
        config: p.config,
        request: new Request("http://127.0.0.1:3201/api/staff/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: employee.email, password }),
        }),
      });
      assert.equal(res.status, 200);
      const user = await authenticateNativeStaff(
        p,
        new Headers({
          cookie: res.headers.get("set-cookie")!.split(";")[0],
          origin: process.env.APP_URL!,
        }),
      );
      await enroll(employee.id, personID);
      const grant = await financeCommand(p, boss, {
        protocol: "finance-v1",
        action: "grant-staff",
        expectedActorID: admin.id,
        operationKey: randomUUID(),
        targetStaffID: employee.id,
        personID,
        grantRevision: 0,
        teamID: team.id,
        scopeCaseID: caseID,
        payee: { kind: "company" },
        capability: "approve-terms",
        startsAt: at(-1),
        expiresAt: at(4),
      });
      const revoke = () =>
        financeCommand(p, boss, {
          protocol: "finance-v1",
          action: "revoke-staff",
          expectedActorID: admin.id,
          operationKey: randomUUID(),
          grantID: grant.objectID,
          grantRevision: grant.revision,
          targetStaffID: employee.id,
          personID,
          reason: "Fictional approval authority withdrawn",
        });
      return { user, revoke };
    };
    const { user: alias } = await make(reviewer);
    const { user: independent, revoke } = await make(randomUUID());
    const create = (cmd: unknown) => quoteV3Action(p, boss, cmd);
    const request = async () => ({
      ...x.body,
      expectedCaseRevision: await revision(),
      operationKey: randomUUID(),
    });
    const lines = x.body.quote.lines.map((row, i) => {
      const amountMinor = x.quote.lines[i].unitMinor * row.quantity;
      const beneficiary = row.paymentArrangement.collection?.beneficiary;
      return {
        clientLineKey: row.clientLineKey,
        currency: "CNY",
        amountMinor,
        direction: row.paymentArrangement.kind,
        purpose: beneficiary ? "collection" : "service",
        payee: { kind: "company" },
        beneficiary: beneficiary ? { kind: "provider", id: beneficiary.id } : null,
        refundTermsVersion: 1,
        publicNote: "按已披露条款办理退改",
        prepayment: amountMinor ? "required" : "zero-price",
        installments: amountMinor
          ? [
              {
                installmentID: randomUUID(),
                currency: "CNY",
                amountMinor,
                node: "start",
                deadline: { event: "terms-signed", afterSeconds: 3600 },
              },
            ]
          : [],
      };
    });
    const original = await request();
    const draft = { ...original, paymentPlan: { previousVersion: 0, lines } };
    await denied(() => create(draft));
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_term_scopes(case_id) VALUES(${caseID})`);
    });
    const other = x.f.neighbor.c.id;
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_term_scopes(case_id) VALUES(${other})`);
    });
    await denied(() =>
      financeStorage(p, false, ({ req }) => assertLegacyCaseWritable(p, other, req)),
    );
    await denied(() => create(original));
    for (const change of [
      () => lines.slice(0, -1),
      () => [
        {
          ...lines[0],
          direction: "pay-third-party",
          purpose: "direct",
          payee: { kind: "provider", id: 1 },
        },
        ...lines.slice(1),
      ],
      () => [
        ...lines.slice(0, 2),
        { ...lines[2], beneficiary: { kind: "provider", id: lines[2].beneficiary!.id + 1 } },
      ],
      () => [
        { ...lines[0], installments: [{ ...lines[0].installments[0], amountMinor: 1 }] },
        ...lines.slice(1),
      ],
      () => [lines[0], lines[0], lines[2]],
    ])
      await denied(() =>
        create({ ...original, paymentPlan: { previousVersion: 0, lines: change() } }),
      );
    const prepare = async (previousVersion: number) => {
      const cmd = { ...(await request()), paymentPlan: { previousVersion, lines } };
      const saved = await create(cmd);
      assert.equal((await create(cmd)).duplicate, true);
      const quote = saved.quote!;
      const row = async () =>
        (await db.query("SELECT * FROM service_quotes WHERE id=$1", [quote])).rows[0];
      const current = await row();
      const terms = (await db.query("SELECT * FROM finance_terms WHERE quote_id=$1", [quote]))
        .rows[0];
      assert.equal(terms.version, previousVersion + 1);
      assert.equal(terms.plan.contractFingerprint, current.contract_fingerprint);
      const target = async () => ({
        protocol: "quote-v3",
        caseID,
        expectedCaseRevision: await revision(),
        operationKey: randomUUID(),
        quote,
        expectedQuoteUpdatedAt: (await row()).updated_at.toISOString(),
        expectedActorID: actor.id,
      });
      const jointDigest = terms.joint_digest;
      const submit = { ...(await target()), action: "submit-review" };
      await denied(() => quoteV3Action(p, actor, submit));
      await quoteV3Action(p, actor, { ...submit, jointDigest });
      const ids = current.lines.map((l: { lineId: string }) => l.lineId);
      const decision = {
        ...(await x.decision()),
        ...(await target()),
        expectedActorID: manager.id,
        confirmations: {
          responsibility: [...ids].sort(),
          priceAdjustment: [ids[2]],
          collection: [ids[2]],
          unknownCost: [ids[0], ids[2]].sort(),
        },
      };
      await denied(() => quoteV3Action(p, x.manager, { ...decision, jointDigest: "a".repeat(64) }));
      await quoteV3Action(p, x.manager, { ...decision, jointDigest });
      const approval = {
        protocol: "finance-v1",
        action: "approve-terms",
        expectedActorID: independent.id,
        operationKey: randomUUID(),
        caseID,
        expectedCaseRevision: await revision(),
        objectID: terms.id,
        expectedRevision: terms.version,
        termsVersion: terms.version,
        termsDigest: terms.terms_digest,
        effectiveFingerprint: current.contract_fingerprint,
        jointDigest,
      };
      const send = async (digest = jointDigest) =>
        quoteV3Action(p, actor, { ...(await target()), action: "send", jointDigest: digest });
      await denied(() => send());
      await denied(() => financeCommand(p, alias, { ...approval, expectedActorID: alias.id }), 403);
      await denied(() =>
        financeCommand(p, independent, { ...approval, termsVersion: terms.version + 1 }),
      );
      const [result, retry] = await Promise.all([
        financeCommand(p, independent, approval),
        financeCommand(p, independent, approval),
      ]);
      assert.deepEqual(retry, result);
      assert.deepEqual(await financeCommand(p, independent, approval), result);
      await denied(() =>
        financeCommand(p, independent, { ...approval, operationKey: randomUUID() }),
      );
      await denied(async () => quoteV3Action(p, actor, { ...(await target()), action: "send" }));
      return { row, send, approval, result, quote };
    };
    const first = await prepare(0);
    await denied(async () =>
      create({ ...(await request()), paymentPlan: { previousVersion: 0, lines } }),
    );
    const next = await prepare(1);
    await denied(() => first.send());
    await denied(() => next.send(first.approval.jointDigest));
    await next.send();
    const sent = await next.row();
    assert.equal(sent.status, "sent");
    assert.equal(
      await financeStorage(p, true, ({ req }) => canOfferCustomerQuote(p, req, caseID)),
      false,
    );
    assert.equal(sent.contract_fingerprint, next.approval.effectiveFingerprint);
    assert.deepEqual(
      await readFinanceReceipt(
        p,
        { kind: "staff", user: independent },
        first.approval.operationKey,
      ),
      first.result,
    );
    await denied(() =>
      confirmQuoteV3(p, principal, {
        ...body,
        key: randomUUID(),
        quote: next.quote,
        expectedQuoteUpdatedAt: sent.updated_at.toISOString(),
        expectedQuoteFingerprint: sent.contract_fingerprint,
      }),
    );
    assert.equal((await next.row()).status, "sent");
    const last = await prepare(2);
    await revoke();
    await denied(() => last.send(), 403);
    await denied(
      () => readFinanceReceipt(p, { kind: "staff", user: independent }, last.approval.operationKey),
      403,
    );
    await assert.rejects(db.query("UPDATE finance_terms SET plan='{}'"), /owned transaction/);
    await db.query("BEGIN");
    try {
      await assert.rejects(downgradeTerms(db), /Preserve finance terms/);
    } finally {
      await db.query("ROLLBACK");
    }
    await restore(db);
    console.log(
      "PASS FIN03 frozen line, beneficiary, independent approval, prior envelope, legacy refusal, upgrade and restore",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

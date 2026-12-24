import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";
import type { FinancePrincipal } from "../../src/server/finance/commands";
import type { CrmActor } from "../../src/server/crm/access";
import { financePreflight } from "../helpers/finance-preflight.mjs";

await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-outflow-access");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { accessFixture } = await import("../helpers/finance-outflow-access");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { parseOutflow } = await import("../../src/lib/finance/outflow-protocol");
    const {
      a,
      history,
      pay,
      base,
      fresh,
      proposal,
      planDigest,
      customer,
      customerGrant,
      expectedCustomerID,
      alias,
      owner,
      providerReviewer,
      actor,
    } = await accessFixture(p, db);
    const { denied, independent, boss, x } = a.f;
    const view = await customerGrant("view-funds", 0);
    await customerGrant("request-refund", 1);
    const { authorizeOutflow } = await import("../../src/server/finance/outflow-access");
    const check = (principal: FinancePrincipal, fields: object) =>
      financeStorage(p, false, (ctx) =>
        authorizeOutflow(
          ctx,
          principal,
          parseOutflow({ ...base, operationKey: randomUUID(), ...fields }),
        ),
      );
    const staff = (user: CrmActor, action: string, fields: object) =>
      check({ kind: "staff", user }, { expectedActorID: user.id, action, ...fields });
    const request = { expectedCustomerID, action: "request-refund", ...fresh };
    await check(customer, request);
    await denied(
      () => check(customer, { ...request, entries: [{ ...fresh.entries[0], currency: "EUR" }] }),
      404,
    );
    await denied(() => check(customer, { ...request, termsVersion: base.termsVersion + 1 }), 409);
    await denied(
      () => check(customer, { ...request, expectedCustomerID: expectedCustomerID + 1 }),
      403,
    );
    await denied(() => check({ kind: "staff", user: boss }, request), 403);
    await denied(
      () =>
        check(customer, {
          ...request,
          entries: [{ ...fresh.entries[0], allocationKey: randomUUID() }],
        }),
      404,
    );
    const { financeTermsFixture } = await import("../helpers/finance-terms-fixture");
    const other = await financeTermsFixture(p, db);
    const third = await pay(other.body.expectedCustomerID);
    await denied(() => check(customer, { ...request, entries: third.approval.entries }), 404);
    const open = (user: CrmActor) => staff(user, "request-refund-for-case", fresh);
    await denied(() => open(boss), 403);
    await denied(() => open(other.actor), 404);
    await denied(() => a.grant(Number(boss.id), "approve-refund", 0), 403);
    await a.grant(Number(actor.id), "request-refund-for-case", 1);
    await open(actor);
    await owner(Number(independent.id));
    await denied(() => open(actor), 403);
    await owner(Number(actor.id));
    history.asStaff(Number(actor.id));
    await history.refundStep("request-refund-for-case", fresh);
    const existing = { objectID: 1, expectedRevision: 1 };
    const proposer = (await a.f.make(randomUUID())).user;
    await a.grant(Number(proposer.id), "propose-refund", 1);
    const propose = () => staff(proposer, "propose-refund", { ...existing, ...proposal });
    await propose();
    history.asStaff(Number(proposer.id));
    await history.refundStep("propose-refund", proposal);
    const agree = {
      ...existing,
      expectedRevision: 2,
      expectedCustomerID,
      action: "agree-refund",
      ...proposal,
      planDigest,
      agree: true,
    };
    await denied(() => check(customer, agree), 403);
    await customerGrant("agree-refund", 2);
    await check(customer, agree);
    await denied(() => check(customer, { ...agree, objectID: 2 }), 404);
    console.log(
      "PASS separate customer actions, original payer, current owner and team, no self grant",
    );
    await history.refundStep("agree-refund", agree);
    const { readOutflowReceipt, financeCommand } =
      await import("../../src/server/finance/commands");
    const consentKey = (
      await db.query("SELECT operation_key FROM finance_events WHERE action='agree-refund'")
    ).rows[0].operation_key;
    assert.deepEqual(await readOutflowReceipt(p, customer, consentKey), {
      action: "agree-refund",
      operationKey: consentKey,
      resultCode: "recorded",
    });
    await financeCommand(p, boss, {
      protocol: "finance-v1",
      expectedActorID: boss.id,
      operationKey: randomUUID(),
      caseID: base.caseID,
      expectedCaseRevision: await a.f.revision(),
      action: "revoke-customer",
      targetCustomerID: expectedCustomerID,
      grantRevision: 3,
      grantID: view.objectID,
      reason: "Fictional view withdrawn",
    });
    await denied(() => check(customer, request), 403);
    await denied(() => readOutflowReceipt(p, customer, consentKey), 404);
    const applicant = await alias(Number(actor.id));
    const promoted = await p.update({
      collection: "staff",
      user: a.f.admin,
      id: applicant.id,
      data: { role: "admin", additionalRoles: ["finance"] },
    });
    const admin = await x.f.refresh(promoted);
    const approve = (user: CrmActor) =>
      staff(user, "approve-refund", { ...existing, expectedRevision: 3, ...history.approval });
    await a.grant(Number(admin.id), "approve-refund", 1);
    await denied(() => approve(admin), 403);
    await a.grant(Number(proposer.id), "approve-refund", 2);
    await denied(() => approve(proposer), 403);
    await a.grant(Number(independent.id), "approve-refund", 3);
    await approve(independent);
    await denied(
      () =>
        staff(independent, "approve-refund", {
          ...existing,
          expectedRevision: 3,
          ...history.approval,
          aftercareKey: randomUUID(),
        }),
      404,
    );
    const temp = (await a.f.make(randomUUID())).user;
    const roster = await db.query(
      "SELECT person_id FROM finance_staff_bindings WHERE staff_id=$1",
      [temp.id],
    );
    const expiresAt = (
      await db.query("SELECT clock_timestamp()+interval '3 seconds' AS expiry")
    ).rows[0].expiry.toISOString();
    await financeCommand(p, boss, {
      protocol: "finance-v1",
      action: "grant-staff",
      operationKey: randomUUID(),
      expectedActorID: boss.id,
      targetStaffID: temp.id,
      personID: roster.rows[0].person_id,
      teamID: x.f.team.id,
      scopeCaseID: base.caseID,
      grantRevision: 1,
      payee: { kind: "company" },
      capability: "approve-refund",
      startsAt: x.f.at(-1),
      expiresAt,
    });
    await approve(temp);
    await db.query(
      "SELECT pg_sleep(greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())))",
      [expiresAt],
    );
    await denied(() => approve(temp), 403);
    console.log(
      "PASS current view required for minimal customer receipt and expired approver denied",
    );
    history.asStaff(Number(independent.id));
    await history.approve(true);
    const begin = (user: CrmActor) =>
      staff(user, "start-outflow", { ...existing, expectedRevision: 4, ...history.attempt() });
    const secondLogin = await alias(Number(independent.id));
    await a.grant(Number(secondLogin.id), "start-outflow", 1);
    await denied(() => begin(secondLogin), 403);
    await a.grant(Number(admin.id), "start-outflow", 2);
    await begin(admin);
    history.asStaff(Number(admin.id));
    await history.begin();
    const executor = (await a.f.make(randomUUID())).user;
    await a.grant(Number(executor.id), "record-outflow", 1);
    await staff(executor, "record-outflow", {
      ...existing,
      expectedRevision: 5,
      ...history.attempt(),
      ...history.external,
    });
    history.asStaff(Number(executor.id));
    await history.record();
    const verify = (user: CrmActor) =>
      staff(user, "verify-outflow", {
        ...existing,
        expectedRevision: 6,
        ...history.attempt(),
        ...history.external,
        recordDigest: history.recordDigest(),
      });
    await denied(() => verify(independent), 403);
    await a.grant(Number(proposer.id), "verify-outflow", 3);
    await denied(() => verify(proposer), 403);
    await a.grant(Number(executor.id), "verify-outflow", 2);
    await denied(() => verify(executor), 403);
    await a.grant(Number(independent.id), "verify-outflow", 4);
    await verify(independent);
    await a.grant(Number(independent.id), "propose-settlement", 5);
    const settlement = {
      objectID: null,
      expectedRevision: 0,
      beneficiaryRef: randomUUID(),
      destinationRef: randomUUID(),
      entries: [
        {
          payableID: 999999,
          payableRevision: 1,
          allocationRevision: 1,
          amountMinor: 10,
          currency: fresh.entries[0].currency,
        },
      ],
      expiresAt: x.f.at(1),
    };
    await denied(() => staff(independent, "propose-settlement", settlement), 404);
    const confirmFailure = (user: CrmActor, attemptKey = history.attempt().attemptKey) =>
      staff(user, "fail-outflow", {
        ...existing,
        expectedRevision: 6,
        ...history.attempt(),
        attemptKey,
        reason: "Confirmed failure",
        evidence: history.external.evidence,
      });
    await denied(() => confirmFailure(independent), 403);
    await a.grant(Number(executor.id), "fail-outflow", 3);
    await denied(() => confirmFailure(executor), 403);
    const otherExecutorLogin = await alias(Number(executor.id));
    await a.grant(Number(otherExecutorLogin.id), "fail-outflow", 1);
    await denied(() => confirmFailure(otherExecutorLogin), 403);
    await a.grant(Number(proposer.id), "fail-outflow", 4);
    await denied(() => confirmFailure(proposer), 403);
    await a.grant(Number(independent.id), "fail-outflow", 6);
    await confirmFailure(independent);
    await denied(() => confirmFailure(independent, randomUUID()), 404);
    console.log(
      "PASS failure confirmation requires separate verification authority and the signed attempt",
    );
    console.log("PASS person-bound applicant, approver, executor and independent verification");

    const key = (
      await db.query(
        "SELECT operation_key FROM finance_events WHERE actor_id=$1 AND action='propose-refund'",
        [proposer.id],
      )
    ).rows[0].operation_key;
    const read = (user: CrmActor, k: string) => readOutflowReceipt(p, { kind: "staff", user }, k);
    assert.equal((await read(proposer, key)).action, "propose-refund");
    await denied(() => read(independent, key), 404);
    await revokeAfterGrants();
    async function revokeAfterGrants() {
      // Use the latest grant revision after adding the independent actions above.
      const row = (
        await db.query(
          "SELECT id,command FROM finance_grants WHERE command->>'capability'='propose-refund'",
        )
      ).rows[0];

      await financeCommand(p, boss, {
        protocol: "finance-v1",
        expectedActorID: boss.id,
        operationKey: randomUUID(),
        action: "revoke-staff",
        targetStaffID: proposer.id,
        personID: row.command.personID,
        grantRevision: 5,
        grantID: row.id,
        reason: "Fictional withdrawal",
      });
    }
    await denied(propose, 403);
    await denied(() => read(proposer, key), 404);
    await denied(() => read(proposer, randomUUID()), 404);
    assert.equal(
      (await db.query("SELECT count(*)::int n FROM finance_receipts WHERE operation_key=$1", [key]))
        .rows[0].n,
      1,
    );
    const { refundHistory } = await import("../helpers/finance-outflow-read");
    const distribution = await a.command(await a.pay(1), a.part(1, 0, 1));
    const surplus = await refundHistory(p, a, distribution, 1, true);
    surplus.asStaff(Number(actor.id));
    await surplus.refundStep("request-refund-for-case", surplus.surplusRequest, false);
    const surplusKey = (
      await db.query(
        "SELECT operation_key FROM finance_receipts WHERE action='request-refund-for-case' AND object_id=2",
      )
    ).rows[0].operation_key;
    assert.equal((await read(actor, surplusKey)).action, "request-refund-for-case");
    await a.send(distribution);
    assert.equal((await read(actor, surplusKey)).action, "request-refund-for-case");
    await owner(Number(independent.id));
    await denied(() => read(actor, surplusKey), 404);
    console.log("PASS old surplus receipt after allocation, then denied on owner change");
    const restricted = await providerReviewer();
    await denied(
      () => staff(restricted, "propose-refund", { ...existing, ...proposal, expectedRevision: 6 }),
      404,
    );
    await denied(
      () => staff(restricted, "propose-refund", { ...existing, ...proposal, termsVersion: 99 }),
      404,
    );
    console.log("PASS provider-only grant cannot select company refund or its version");
    console.log("PASS revoked grant denies new work and old key, original receipt preserved");
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);

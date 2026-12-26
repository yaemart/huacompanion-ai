import { randomUUID } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import type pg from "pg";
import { financeStorage } from "../../src/server/finance/storage";
import { financeCommand } from "../../src/server/finance/commands";
import { allocationFixture } from "./finance-allocate-fixture";
import { refundHistory } from "./finance-outflow-read";

export async function accessFixture(p: Payload, db: pg.Client, label?: string) {
  const a = await allocationFixture(
    p,
    db,
    false,
    undefined,
    undefined,
    undefined,
    undefined,
    label ? { label } : undefined,
  );
  const { actor, x, body, caseID, boss } = a.f;
  const { at } = x.f;
  const expectedCustomerID = body.expectedCustomerID;
  const pay = async (payer: number) => {
    const original = await a.command(
      await a.pay(100),
      a.part(payer === expectedCustomerID ? 0 : 2, 0, 100),
    );
    await a.send(original);
    const history = await refundHistory(p, a, original);
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_payer_proofs(payment_key,root_id,payment_id,payer_ref,evidence_event,customer_id)
 SELECT ${history.paymentKey},r.id,r.payment_id,(p.command->>'payerRef')::uuid,v.event_id,${payer}
 FROM finance_payment_roots r JOIN finance_payments p ON p.id=r.payment_id
 JOIN finance_payment_reviews v ON v.payment_id=p.id AND v.verified WHERE r.payment_id=${original.objectID}`);
    });
    return history;
  };
  const history = await pay(expectedCustomerID);
  const { termsVersion, termsDigest, effectiveFingerprint } = history.base;
  const base = {
    protocol: "finance-outflow-v1",
    caseID,
    termsVersion,
    termsDigest,
    effectiveFingerprint,
    expectedCaseRevision: await a.f.revision(),
  };
  const {
    entries,
    aftercareKey,
    aftercareRevision,
    basisDigest,
    refundTermsVersion,
    planVersion,
    expiresAt,
    planDigest,
  } = history.approval;
  const request = { entries, aftercareKey, aftercareRevision, basisDigest, refundTermsVersion };
  const proposal = { ...request, planVersion, expiresAt };
  const fresh = { ...request, objectID: null, expectedRevision: 0, reason: "Fictional request" };
  const customer = { kind: "customer" as const, customer: a.f.principal };
  const customerGrant = async (capability: string, grantRevision: number) =>
    financeCommand(p, boss, {
      protocol: "finance-v1",
      expectedActorID: boss.id,
      caseID,
      expectedCaseRevision: await a.f.revision(),
      action: "grant-customer",
      targetCustomerID: expectedCustomerID,
      grantRevision,
      operationKey: randomUUID(),
      capability,
      startsAt: at(-1),
      expiresAt: at(3),
    });
  const alias = async (id: number) => {
    const result = await db.query(
      "SELECT person_id FROM finance_staff_bindings WHERE staff_id=$1",
      [id],
    );
    return (await a.f.make(result.rows[0].person_id)).user;
  };
  const providerReviewer = async () => {
    const f = a.f;
    const { team } = x.f;
    const unassigned = (await f.make(randomUUID())).user;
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
    const providerPerson = (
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
      personID: providerPerson.person_id,
      grantRevision: 1,
      teamID: team.id,
      scopeCaseID: caseID,
      capability: "propose-refund",
      payee: { kind: "provider", id: provider },
      startsAt: at(-1),
      expiresAt: at(3),
    });

    return unassigned;
  };
  const owner = async (id: number) =>
    db.query(
      "UPDATE inquiries SET owner_id=$1 WHERE id=(SELECT inquiry_id FROM service_cases WHERE id=$2)",
      [id, caseID],
    );
  return {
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
  };
}

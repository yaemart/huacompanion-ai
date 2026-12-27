import { observeLifecycleRace } from "./quote-lifecycle-race-fixture";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import type { Team } from "../../payload-types";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import type pg from "pg";
import type { Payload } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { financeTermsFixture } from "./finance-terms-fixture";
import { financeCommand } from "../../src/server/finance/commands";
import { financeStorage } from "../../src/server/finance/storage";
import { confirmQuoteV3 } from "../../src/server/customer/quote-v3-confirm";
import { parseFinance } from "../../src/lib/finance/protocol";
import { digestCommand } from "../../src/lib/finance/digest";
import { parseTerms } from "../../src/lib/finance/terms";
import { itemizeConfirmedQuote } from "../../src/server/delivery/itemize";

export async function allocationFixture(
  p: Payload,
  db: pg.Client,
  direct = false,
  sharedTeam?: Team,
  hourly?: "single" | "siblings" | "supplier",
  gate?:
    | "extension"
    | "commission"
    | "direct-deposit"
    | "collection"
    | "replacement"
    | "hundred"
    | "split"
    | "waived"
    | "deadline"
    | "zero",
  supplierID?: number,
  scenario?: {
    label: string;
    expiresInMs?: number;
    beforeConfirm?: (
      f: Awaited<ReturnType<typeof financeTermsFixture>>,
      command: Record<string, unknown>,
    ) => Promise<void>;
    payer?: { id: number; principal: Awaited<ReturnType<typeof financeTermsFixture>>["principal"] };
  },
) {
  const f = await financeTermsFixture(p, db, false, sharedTeam, !!hourly, hourly === "supplier");
  const { actor, independent, caseID, admin, boss, x, lines } = f;
  const { at, team } = x.f;
  const company = { kind: "company" as const };
  const provider = { kind: "provider" as const, id: lines[2].beneficiary!.id };
  await f.enroll(Number(actor.id), randomUUID());
  let authority = boss;
  if (direct) {
    const a = await p.create({
      collection: "staff",
      user: admin,
      data: {
        name: "Fictional provider authority",
        role: "admin",
        password: x.f.password,
        team: team.id,
        email: randomUUID() + "@example.invalid",
        active: true,
      },
    });
    authority = await x.f.refresh(a);
    const person = randomUUID(),
      roster = randomUUID();
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_roster(staff_id,person_id,roster_ref,team_id,authority,provider_id)
        VALUES(${a.id},${person},${roster},${team.id},true,${provider.id})`);
      await query(sql`INSERT INTO finance_staff_bindings(staff_id,person_id,roster_ref,bound_by_id)
        VALUES(${a.id},${person},${roster},${boss.id})`);
    });
  }
  const grant = async (id: number, capability: string, grantRevision: number) => {
    const personID = (
      await db.query("SELECT person_id FROM finance_staff_bindings WHERE staff_id=$1", [id])
    ).rows[0].person_id;
    const result = await financeCommand(p, authority, {
      protocol: "finance-v1",
      action: "grant-staff",
      operationKey: randomUUID(),
      expectedActorID: authority.id,
      teamID: team.id,
      targetStaffID: id,
      personID,
      scopeCaseID: caseID,
      capability,
      payee: direct ? provider : company,
      grantRevision,
      startsAt: at(-1),
      expiresAt: at(3),
    });
    return () =>
      financeCommand(p, authority, {
        protocol: "finance-v1",
        action: "revoke-staff",
        operationKey: randomUUID(),
        expectedActorID: authority.id,
        targetStaffID: id,
        personID,
        grantRevision: grantRevision + 1,
        grantID: result.objectID,
        reason: "Fictional withdrawal",
      });
  };
  if (direct) {
    await grant(Number(independent.id), "approve-terms", 1);
    const second = x.body.quote.lines[1];
    second.responsibility.payee = {
      ...provider,
      basisRef: "DIRECT",
      duty: "Provider receives own fee",
    };
    second.paymentArrangement.kind = "pay-third-party";
    if (gate === "direct-deposit")
      second.paymentArrangement.depositNote = "Rental agency collects the deposit directly";
    Object.assign(lines[1], { direction: "pay-third-party", purpose: "direct", payee: provider });
  } else {
    x.body.quote.lines[1].paymentArrangement.depositNote = "Separately agreed deposit";
    lines[1].purpose = "deposit";
  }
  const last = x.body.quote.lines[2];
  if (gate === "collection") last.quantity = 20;
  last.adjustment = {
    unitMinor: 500,
    reason: "Fictional collection",
    customerNote: "Third party collection",
  };
  const amountMinor = 500 * last.quantity;
  Object.assign(lines[2], {
    amountMinor,
    prepayment: "required",
    installments: [{ ...lines[0].installments[0], installmentID: randomUUID(), amountMinor }],
  });
  assert.ok(lines[0].amountMinor > 100);
  const first = lines[0].installments[0];
  first.amountMinor = 100;
  lines[0].installments.push({
    ...first,
    installmentID: randomUUID(),
    amountMinor: lines[0].amountMinor - 100,
  });
  if (hourly) {
    const count = gate === "collection" ? 3 : hourly === "single" ? 1 : 2;
    lines.splice(count);
    x.body.quote.lines.splice(count);
    assert.equal(lines[0].amountMinor, 100000);
    lines[0].installments = [{ ...first, amountMinor: 100000 }];
  }
  if (hourly === "supplier") {
    const supplier = { ...provider, id: supplierID ?? provider.id };
    const row = x.body.quote.lines[0];
    const capability = await x.f.createCapability(x.f.operator, {
      subjectType: "provider",
      staff: null,
      provider: supplier.id,
      backup: x.f.alternative.id,
    });
    await p.update({
      collection: "provider-capabilities",
      id: x.f.alternative.id,
      context: { capabilityWriteToken },
      data: { revision: 2, backup: x.f.capability.id },
    });
    row.capabilityID = capability.id;
    row.fulfillment = "supplier";
    row.responsibility.execution = { ...row.responsibility.execution, ...supplier };
    row.serviceWindow.startsAt = new Date(Date.now() + 15000).toISOString();
  }
  if (gate === "replacement") {
    x.body.quote.lines[0].quantity = 3;
    Object.assign(lines[0], {
      amountMinor: 30000,
      installments: [{ ...first, amountMinor: 30000 }],
    });
  } else if (gate === "hundred") {
    const row = x.body.quote.lines[0];
    row.adjustment = { unitMinor: 1000, reason: "Fictional fee", customerNote: "Ten hours at ten" };
    Object.assign(lines[0], {
      amountMinor: 10000,
      installments: [{ ...first, amountMinor: 10000 }],
    });
  } else if (gate && gate !== "collection" && gate !== "direct-deposit") {
    await p.update({
      collection: "provider-capabilities",
      id: x.f.alternative.id,
      context: { capabilityWriteToken },
      data: { revision: 2, backup: x.f.capability.id },
    });
    const row = x.body.quote.lines[0];
    row.serviceWindow.startsAt = new Date(Date.now() + 12000).toISOString();
    const line = lines[0];
    if (gate === "extension") {
      row.quantity = 2;
      Object.assign(line, { amountMinor: 20000, installments: [{ ...first, amountMinor: 20000 }] });
    }
    if (gate === "commission") {
      row.quantity = 8;
      Object.assign(line, { amountMinor: 80000, installments: [{ ...first, amountMinor: 80000 }] });
    }
    if (gate === "split") {
      line.installments = [
        { ...first, node: "schedule", amountMinor: 30000 },
        { ...first, installmentID: randomUUID(), amountMinor: 70000 },
      ];
    }
    if (gate === "waived") {
      line.prepayment = "waived";
      Object.assign(line.installments[0], {
        node: "completion",
        deadline: { event: "completion-signed", afterSeconds: 3600 },
      });
    }
    if (gate === "deadline") Object.assign(line.installments[0], { deadline: { at: at(-1) } });
    if (gate === "zero") {
      row.adjustment = { unitMinor: 0, reason: "Fictional free service", customerNote: "No fee" };
      Object.assign(line, { prepayment: "zero-price", amountMinor: 0, installments: [] });
    }
  }
  if (scenario) {
    x.body.quote.title = scenario.label;
    x.body.quote.lines[0].label = scenario.label;
  }
  const draft = await f.prepare(
    0,
    scenario?.expiresInMs ? new Date(Date.now() + scenario.expiresInMs).toISOString() : undefined,
  );
  await draft.send();
  const sent = await draft.row();
  const t = (
    await db.query(
      `SELECT t.*,a.envelope FROM finance_terms t JOIN finance_term_approvals a ON t.id=a.terms_id WHERE t.id=$1`,
      [draft.approval.objectID],
    )
  ).rows[0];
  const confirmation = {
    ...f.body,
    ...(scenario?.payer && { expectedCustomerID: scenario.payer.id }),
    quote: draft.quote,
    key: randomUUID(),
    confirmationVersion: 3,
    agree: true,
    expectedQuoteUpdatedAt: sent.updated_at.toISOString(),
    expectedQuoteFingerprint: sent.contract_fingerprint,
    jointDigest: draft.approval.jointDigest,
    envelopeDigest: t.envelope,
  };
  await scenario?.beforeConfirm?.(f, confirmation);
  await confirmQuoteV3(p, scenario?.payer?.principal ?? f.principal, confirmation);
  const plan = parseTerms(t.plan);
  const itemize = async () =>
    itemizeConfirmedQuote(p, actor, {
      protocol: "delivery-itemize-v1",
      caseID,
      quoteID: draft.quote,
      quoteRevision: plan.quoteRevision,
      contractFingerprint: plan.contractFingerprint,
      expectedActorID: actor.id,
      expectedCaseRevision: await f.revision(),
      operationKey: randomUUID(),
    });
  await grant(Number(actor.id), "register-payment", 0);
  await grant(Number(independent.id), "verify-payment", direct ? 2 : 1);
  const revoke = await grant(Number(independent.id), "allocate", direct ? 3 : 2);
  const register = async (amountMinor: number, occurredAt = at(-1), account?: number) => {
    const base = { protocol: "finance-v1", caseID, expectedCaseRevision: await f.revision() };
    const facts = {
      channel: "fixture-bank",
      merchantAccountID: account ?? (direct ? 12 : 7),
      direction: "inbound",
      reference: randomUUID().replaceAll("-", ""),
      amountMinor,
      payerRef: randomUUID(),
      occurredAt,
      currency: plan.currency,
      payee: direct ? provider : company,
    };
    const evidence = async (settled: boolean) => {
      const reference = randomUUID(),
        source = direct ? "provider" : "bank";
      const contentDigest = createHash("sha256")
        .update(JSON.stringify([reference, settled ? facts : null]))
        .digest("hex");
      await financeStorage(p, false, async ({ query }) => {
        await query(sql`INSERT INTO finance_payment_evidence(reference,case_id,source,content_digest,settlement)
          VALUES(${reference},${caseID},${source},${contentDigest},${settled ? JSON.stringify(facts) : null}::jsonb)`);
      });
      return { source, reference, contentDigest };
    };
    const record = {
      ...base,
      ...facts,
      expectedActorID: actor.id,
      operationKey: randomUUID(),
      objectID: null,
      expectedRevision: 0,
      action: "register-payment",
      evidence: await evidence(false),
    };
    const saved = await financeCommand(p, actor, record);
    return {
      ...base,
      action: "verify-payment",
      operationKey: randomUUID(),
      expectedActorID: independent.id,
      objectID: saved.objectID,
      expectedRevision: saved.revision,
      paymentDigest: digestCommand(parseFinance(record)),
      evidence: await evidence(true),
    };
  };
  const pay = async (amountMinor: number, occurredAt = at(-1), account?: number) =>
    financeCommand(p, independent, await register(amountMinor, occurredAt, account));
  const part = (
    i: number,
    n: number,
    amountMinor: number,
    lineRevision = 1,
    installmentRevision = 1,
  ) => {
    const line = plan.lines[i];
    return {
      lineId: line.lineId,
      sourceVersion: line.sourceVersion,
      installmentID: line.installments[n].installmentID,
      lineRevision,
      installmentRevision,
      amountMinor,
      purpose: line.purpose,
      payee: line.payee,
      beneficiary: line.beneficiary,
      currency: line.currency,
      sourceDetailID: randomUUID(),
    };
  };
  const command = async (
    payment: { objectID: number; revision: number },
    ...entries: ReturnType<typeof part>[]
  ) => ({
    protocol: "finance-v1",
    action: "allocate",
    operationKey: randomUUID(),
    caseID,
    expectedCaseRevision: await f.revision(),
    expectedActorID: independent.id,
    objectID: payment.objectID,
    expectedRevision: payment.revision,
    termsVersion: t.version,
    termsDigest: t.terms_digest,
    effectiveFingerprint: plan.effectiveFingerprint,
    batchKey: randomUUID(),
    entries,
  });
  return {
    f,
    grant,
    plan,
    termsID: Number(t.id),
    part,
    pay,
    register,
    command,
    itemize,
    revoke,
    send: (cmd: unknown) => financeCommand(p, independent, cmd),
  };
}

export const allocationRace =
  (p: Payload) => async (first: () => Promise<unknown>, second: () => Promise<unknown>) => {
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
      first,
      second,
    );
  };

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { GrantCommand, GrantReceipt } from "../../src/lib/customer-access";
import { businessCustomer, businessCase } from "./customer-business-fixture";
import { acceptanceBase, acceptancePost } from "./customer-acceptance-server";

export async function acceptanceFixtures(p: Payload) {
  const password = randomUUID();
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional acceptance administrator",
      email: `${randomUUID()}@example.invalid`,
      password,
      role: "admin",
      active: true,
    },
  });
  const login = async (staff: Staff) => {
    const r = await acceptancePost("/api/staff/login", { email: staff.email, password });
    assert.equal(r.status, 200);
    return { authorization: "JWT " + (await r.json()).token };
  };
  const headers = await login(admin);
  const team = await p.create({ collection: "teams", data: { name: "Fictional company team" } });
  const company = await p.create({
    collection: "crm-clients",
    data: {
      reference: randomUUID(),
      kind: "company",
      displayName: "Fictional two-contact company",
      language: "en",
      team: team.id,
      owner: admin.id,
      status: "active",
      revision: 1,
    },
  });
  const a = await businessCustomer(p, false),
    b = await businessCustomer(p, false);
  for (const [i, customer] of [a, b].entries())
    await p.create({
      collection: "crm-contacts",
      data: {
        client: company.id,
        name: "Fictional contact " + i,
        email: customer.account.email,
        isPrimary: i === 0,
        status: "active",
        revision: 1,
      },
    });
  const service = await businessCase(p, admin);
  const historical = await businessCase(p, admin);
  await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: a.account.id,
      inquiry: historical.inquiry.id,
      active: true,
      dedupe: randomUUID(),
      verifiedBy: admin.id,
      verifiedAt: new Date().toISOString(),
      verificationReason: "Fictional independently verified legacy account relationship",
    },
  });
  const oldConfirmation = await acceptancePost(
    "/api/business/customer",
    {
      action: "confirm",
      quote: historical.quote.id,
      key: randomUUID(),
      expectedCustomerID: a.account.id,
      expectedQuoteUpdatedAt: historical.quote.updatedAt,
      confirmationTrack: "legacy",
    },
    { cookie: "hua-customer=" + a.token },
  );
  assert.equal(oldConfirmation.status, 200);
  const oldQuote = await p.findByID({ collection: "service-quotes", id: historical.quote.id });
  const oldEvents = await p.find({
    collection: "service-events",
    where: { serviceCase: { equals: historical.c.id } },
  });
  await p.create({
    collection: "crm-inquiry-links",
    data: {
      client: company.id,
      inquiry: service.inquiry.id,
      active: true,
      revision: 1,
      linkedBy: admin.id,
      linkedAt: new Date().toISOString(),
      reason: "Fictional shared company inquiry",
    },
  });
  const cutover = async (customerID: number) => {
    const r = await fetch(
      acceptanceBase +
        `/api/customer/access?resource=cutover-preview&customerID=${customerID}&expectedActorID=${admin.id}`,
      { headers },
    );
    assert.equal(r.status, 200);
    const preview = await r.json();
    assert.deepEqual(preview.blocked, []);
    return {
      action: "apply-cutover",
      operationKey: randomUUID(),
      expectedActorID: admin.id,
      customerID,
      baselineDigest: preview.baselineDigest,
      reason: "Fictional explicit administrator conversion approval",
      confirmations: [],
    };
  };
  const grant = async (
    customerID: number,
    caseID: number,
    capability: "view" | "confirm-quote",
    expected: { view: number; confirm: number },
  ) => {
    const command: GrantCommand = {
      action: "grant",
      operationKey: randomUUID(),
      expectedActorID: admin.id,
      customerID,
      target: { kind: "service-case", id: caseID },
      capability,
      expected,
      reason: "Fictional explicit service permission",
      evidence: "Fictional customer identity and specific consent evidence",
      origin: { kind: "independent" },
    };
    return command;
  };
  const act = async (command: unknown, h = headers): Promise<GrantReceipt> => {
    const r = await acceptancePost("/api/customer/access", command, h);
    assert.equal(r.status, 200);
    return r.json();
  };
  return {
    p,
    admin,
    password,
    login,
    headers,
    team,
    company,
    a,
    b,
    service,
    cutover,
    grant,
    act,
    historical,
    oldQuote,
    oldEvents,
  };
}
export type AcceptanceFixture = Awaited<ReturnType<typeof acceptanceFixtures>>;

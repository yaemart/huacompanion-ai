import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import type { ServiceQuote, ServiceQuoteV3Receipt } from "../../payload-types";
import { businessAction } from "../../src/server/business/service";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { confirmQuoteV3 } from "../../src/server/customer/quote-v3-confirm";
import { authenticateQuoteV3Customer } from "../../src/server/customer/quote-v3-auth";
import { reportingRead } from "../../src/server/reporting/service";
import { businessCustomer, businessGrant } from "./customer-business-fixture";
import { quoteCommandFixture } from "./quote-command-fixture";
import { approveSingleUnknownLifecycle } from "./quote-lifecycle-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteAcceptanceReporting(p: Payload, db: pg.Client) {
  const f = await quoteCommandFixture(p);
  const inquiry = await p.create({
    collection: "inquiries",
    user: f.admin,
    data: {
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      name: "Fictional reporting inquiry",
      email: "report@example.invalid",
      categories: ["medical"],
      city: "Shanghai",
      status: "new",
      team: f.team.id,
      owner: f.operator.id,
    },
  });
  const { case: caseID } = await businessAction(p, f.operator, {
    action: "create",
    inquiry: inquiry.id,
    title: "Reporting fixture",
    key: randomUUID(),
  });
  const read = async (actor = f.operator) =>
    (await reportingRead(p, actor, { category: "medical" })).summary;
  const create = async () =>
    approveSingleUnknownLifecycle(p, f, {
      ...structuredClone(f.intent),
      operationKey: randomUUID(),
      caseID,
      expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: caseID }))
        .revision,
    });
  const first = await create();
  const withdraw = async (q: typeof first) =>
    quoteV3Action(p, f.actor, {
      ...(await q.send()),
      action: "withdraw",
      reason: "Fictional withdrawal",
    });
  assert.deepEqual((await read()).funnel, { inquiries: 1, quoted: 0, won: 0 });
  await withdraw(first);
  assert.equal((await read()).firstResponse.measuredCount, 0);
  const sent = await create();
  await quoteV3Action(p, f.actor, await sent.send());
  const measured = await read();
  assert.deepEqual(
    measured.funnel,
    { inquiries: 1, quoted: 1, won: 0 },
    "a sent format 3 must enter the original funnel",
  );
  const when = (await sent.row())!.sentAt!;
  assert.equal(measured.firstResponse.measuredCount, 1);
  assert.equal(
    measured.firstResponse.medianMinutes,
    (Date.parse(when) - Date.parse(inquiry.createdAt)) / 60000,
  );
  await withdraw(sent);
  assert.deepEqual((await read()).firstResponse, measured.firstResponse);
  assert.deepEqual((await read()).funnel, measured.funnel);
  const accepted = await create();
  await quoteV3Action(p, f.actor, await accepted.send());
  const customer = await businessCustomer(p);
  for (const capability of ["view", "confirm-quote"] as const)
    await businessGrant(p, f.admin, customer.account.id, "service-case", caseID, capability);
  const principal = await authenticateQuoteV3Customer(
    p,
    new Headers({ cookie: "hua-customer=" + customer.token }),
  );
  const body = {
    action: "confirm",
    confirmationVersion: 2,
    quote: accepted.quote.id,
    key: randomUUID(),
    expectedCustomerID: customer.account.id,
    expectedQuoteUpdatedAt: (await accepted.row())!.updatedAt,
    expectedQuoteFingerprint: accepted.quote.contractFingerprint,
  };
  await confirmQuoteV3(p, principal, body);
  assert.equal((await confirmQuoteV3(p, principal, body)).duplicate, true);
  const fresh = await create();
  await quoteV3Action(p, f.actor, await fresh.send());
  assert.equal((await accepted.row())!.status, "superseded");
  const before = await databaseFingerprints(db);
  const actual = await read();
  assert.deepEqual(
    actual.funnel,
    { inquiries: 1, quoted: 1, won: 1 },
    "original signed confirmation survives replay and supersession",
  );
  assert.deepEqual(actual.firstResponse, measured.firstResponse);
  assert.deepEqual((await read(f.manager)).funnel, actual.funnel);
  for (const actor of [f.other, f.foreignManager])
    assert.deepEqual((await read(actor)).funnel, { inquiries: 0, quoted: 0, won: 0 });
  assert.doesNotMatch(
    JSON.stringify(actual),
    /contractFingerprint|internalCost|costVersion|reviewReason|qualification/i,
  );
  const find = p.db.find.bind(p.db);
  for (const mode of ["paged", "bad-contract", "missing-receipt", "bad-signature"] as const) {
    let exercised = false;
    p.db.find = (async (args: Parameters<typeof find>[0]) => {
      const reportingQuotes =
        args.collection === "service-quotes" && args.select?.contractFingerprint === true;
      if (reportingQuotes && mode === "paged") {
        if (args.page === 2) exercised = true;
        return find({ ...args, limit: 1 });
      }
      const rows = await find(args);
      if (reportingQuotes && mode === "bad-contract") {
        const row = rows.docs.find((v) => v.id === accepted.quote.id) as ServiceQuote | undefined;
        if (row) {
          exercised = true;
          row.title = "Inconsistent frozen title";
        }
      }
      if (
        args.collection === "service-quote-v3-receipts" &&
        (mode === "missing-receipt" || mode === "bad-signature")
      ) {
        const row = rows.docs.find((v) => {
          const r = v as ServiceQuoteV3Receipt;
          return (
            r.quote === accepted.quote.id && (r.record as { action: string }).action === "confirm"
          );
        }) as ServiceQuoteV3Receipt | undefined;
        if (row) {
          exercised = true;
          if (mode === "missing-receipt")
            return {
              ...rows,
              docs: rows.docs.filter((v) => v.id !== row.id),
              totalDocs: rows.totalDocs - 1,
            };
          row.record = { ...(row.record as Record<string, unknown>), resultDigest: "0".repeat(64) };
        }
      }
      return rows;
    }) as typeof find;
    try {
      if (mode === "paged") assert.deepEqual(await read(), actual);
      else await assert.rejects(() => read(), { status: 503, message: "报价历史暂不可核实" });
      assert.ok(exercised, mode);
    } finally {
      p.db.find = find;
    }
  }
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS B15 original reporting funnel and first response follow sent and confirmed format 3 only within inquiry scope, once across withdrawal, replay and supersession",
  );
}

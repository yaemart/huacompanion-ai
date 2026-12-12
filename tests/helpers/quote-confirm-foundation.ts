import assert from "node:assert/strict";
import { mock } from "node:test";
import type { Payload } from "payload";
import type pg from "pg";
import type { ServiceQuote } from "../../payload-types";
import { relationID } from "../../src/cms/access";
import { parseQuoteV3Confirm } from "../../src/lib/quote-v3-protocol";
import { validateQuoteV3Stored } from "../../src/lib/quote-v3-contract";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import { readQuoteV3ConfirmationState } from "../../src/server/business/quote-v3-receipts";
import {
  requireConfirmationTime,
  verifyConfirmationReferences,
} from "../../src/server/customer/quote-v3-references";
import { confirmAccessQuote } from "../../src/server/customer/business-confirm";
import { authenticateQuoteV3Customer } from "../../src/server/customer/quote-v3-auth";
import { businessCustomer } from "./customer-business-fixture";
import { quoteConfirmFixture, type VerifyReferencesUnderTest } from "./quote-confirm-fixture";
import { databaseFingerprints } from "./database-fingerprints";

// Test composition only: this authorizes and reads foundations; it never confirms or writes.
export const verifyConfirmFoundation: VerifyReferencesUnderTest = (p, principal, raw) =>
  quoteV3Transaction(p, async (req) => {
    const body = JSON.stringify(parseQuoteV3Confirm(raw));
    const state = await readQuoteV3ConfirmationState(p, principal, body, req);
    assert.equal(state.prior, null);
    const meta = await p.db.findOne<ServiceQuote>({
      collection: "service-quotes",
      where: { id: { equals: JSON.parse(body).quote } },
      req,
    });
    const q = validateQuoteV3Stored(meta);
    assert.equal(q.serviceCase, state.caseID);
    const c = await p.findByID({ collection: "service-cases", id: state.caseID, depth: 0, req });
    const inquiry = await p.findByID({
      collection: "inquiries",
      id: relationID(c.inquiry)!,
      depth: 0,
      req,
    });
    const team = relationID(inquiry.team);
    assert.equal(typeof team, "number");
    await verifyConfirmationReferences(p, req, q, team as number);
    requireConfirmationTime(q, new Date().toISOString());
    return { case: state.caseID, quote: q.id };
  });

export async function quoteConfirmFoundation(p: Payload, db: pg.Client) {
  for (const legacy of [false, true]) {
    const f = await quoteConfirmFixture(p, legacy);
    const before = await databaseFingerprints(db);
    assert.deepEqual(await verifyConfirmFoundation(p, f.principal, f.body), {
      case: f.x.saved.case,
      quote: f.body.quote,
    });
    assert.deepEqual(await databaseFingerprints(db), before);
    assert.equal((await f.row())!.status, "sent");
    console.log(
      "PASS B11a " +
        (legacy ? "legacy8" : "native7") +
        " original Cookie, signed send, source and final-time foundations validate without confirming or writing",
    );
  }
  const f = await quoteConfirmFixture(p);
  const stable = await databaseFingerprints(db);
  for (const [name, principal, raw, status] of [
    ["cloned proof", { ...f.principal }, f.body, 401],
    ["forged identity", f.customer.identity, f.body, 401],
    [
      "wrong expected customer",
      f.principal,
      { ...f.body, expectedCustomerID: f.customer.account.id + 1000000 },
      403,
    ],
    ["wrong track", f.principal, { ...f.body, confirmationTrack: "legacy" }, 404],
    ["old format no downgrade", f.principal, { ...f.body, quote: f.x.f.own.quote.id }, 404],
  ] as const) {
    await assert.rejects(() => verifyConfirmFoundation(p, principal as typeof f.principal, raw), {
      status,
    });
    assert.deepEqual(await databaseFingerprints(db), stable);
    console.log("PASS B11a " + name + " denied before reference use; all-table zero writes");
  }
  const viewOnly = await quoteConfirmFixture(p, false, false, true);
  const other = await businessCustomer(p);
  const principal = await authenticateQuoteV3Customer(
    p,
    new Headers({ cookie: `hua-customer=${other.token}` }),
  );
  const before = await databaseFingerprints(db);
  await assert.rejects(() => verifyConfirmFoundation(p, viewOnly.principal, viewOnly.body), {
    status: 404,
  });
  await assert.rejects(
    () =>
      verifyConfirmFoundation(p, principal, {
        ...viewOnly.body,
        expectedCustomerID: other.account.id,
      }),
    { status: 404 },
  );
  await assert.rejects(
    () =>
      confirmAccessQuote(p, f.customer.identity, {
        action: f.body.action,
        quote: f.body.quote,
        key: f.body.key,
        expectedCustomerID: f.body.expectedCustomerID,
        expectedQuoteUpdatedAt: f.body.expectedQuoteUpdatedAt,
      }),
    { status: 409 },
  );
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS B11a view-only/foreign target denied; existing old5 entry still refuses3, no confirmation path enabled",
  );
  const exp = await quoteConfirmFixture(
    p,
    false,
    false,
    false,
    new Date(Date.now() + 60000).toISOString(),
  );
  const atExpiry = await databaseFingerprints(db);
  const find = p.db.findOne.bind(p.db);
  let expired = false;
  p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
    const value = await find(args);
    if (!expired && args.collection === "provider-capabilities") {
      expired = true;
      mock.timers.enable({ apis: ["Date"], now: Date.parse(exp.x.quote.expiresAt) });
    }
    return value;
  }) as typeof find;
  try {
    await assert.rejects(() => verifyConfirmFoundation(p, exp.principal, exp.body), {
      status: 409,
    });
    assert.equal(expired, true);
  } finally {
    p.db.findOne = find;
    mock.timers.reset();
  }
  assert.deepEqual(await databaseFingerprints(db), atExpiry);
  console.log("PASS B11a final canonical time rejects expired quote before any future write");
}

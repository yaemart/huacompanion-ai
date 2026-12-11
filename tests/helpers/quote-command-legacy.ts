import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { ServiceQuote } from "../../payload-types";
import {
  businessAction,
  confirmQuote,
  businessTransaction,
} from "../../src/server/business/service";
import { businessAIAction } from "../../src/server/business/ai";
import { businessCustomer, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import type { quoteCommandChecks } from "./quote-command-checks";

export async function quoteCommandLegacy(
  x: Awaited<ReturnType<typeof quoteCommandChecks>>,
  db: pg.Client,
) {
  const { f, saved, legacy } = x;
  const p = f.p;
  const c = await p.findByID({ collection: "service-cases", id: saved.case });
  const before = await databaseFingerprints(db);
  await assert.rejects(
    () => businessAction(p, f.operator, { ...legacy, revision: c.revision, key: randomUUID() }),
    (error: unknown) =>
      (error as { status: number }).status === 409 && /格式3/.test((error as Error).message),
    "an otherwise valid legacy summary must be sealed for the entire mixed-format case",
  );
  for (const action of ["quote", "send", "stage", "withdraw", "arrange"])
    await assert.rejects(
      () =>
        businessAction(p, f.operator, {
          action,
          id: c.id,
          revision: c.revision,
          key: randomUUID(),
          quote: f.own.quote.id,
          stage: "paused",
          reason: "Fictional old intent",
        }),
      (error: unknown) =>
        (error as { status: number }).status === 409 && /格式3/.test((error as Error).message),
    );
  assert.deepEqual(await businessAction(p, f.operator, legacy), { case: c.id, duplicate: true });
  assert.deepEqual(await databaseFingerprints(db), before);
  const inquiry = await p.findByID({ collection: "inquiries", id: f.own.inquiry.id });
  const task = await p.create({
    collection: "business-ai-tasks",
    data: {
      serviceCase: c.id,
      dedupe: randomUUID(),
      fingerprint: randomUUID(),
      status: "succeeded",
      createdBy: f.operator.id,
      input: { caseRevision: c.revision, inquiryUpdatedAt: inquiry.updatedAt },
      result: {},
    },
  });
  const stable = await databaseFingerprints(db);
  for (const action of ["adopt", "revise"])
    await assert.rejects(
      () =>
        businessAIAction(p, f.operator, {
          action,
          id: c.id,
          task: task.id,
          revision: c.revision,
          key: randomUUID(),
          checked: true,
          baseQuote: f.own.quote.id,
          quote: {
            title: "Fictional old AI",
            scope: "Explicit",
            included: "Explicit",
            excluded: "Explicit",
            terms: "Explicit",
            currency: "CNY",
            expiresAt: f.at(48),
            lines: [{ label: "Explicit", quantity: 1, unitMinor: 10000 }],
          },
        }),
      (error: unknown) =>
        (error as { status: number }).status === 409 && /格式3/.test((error as Error).message),
    );
  assert.deepEqual(await databaseFingerprints(db), stable);
  const old = await businessCustomer(p, false);
  const native = await businessCustomer(p);
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: old.account.id,
      inquiry: f.own.inquiry.id,
      active: true,
      verifiedBy: f.admin.id,
      verifiedAt: new Date().toISOString(),
      verificationReason: "Fictional explicit legacy link",
      dedupe: randomUUID(),
    },
  });
  await businessGrant(p, f.admin, native.account.id, "service-case", c.id, "confirm-quote");
  await businessGrant(p, f.admin, native.account.id, "service-case", c.id, "view");
  const quote = await p.db.findOne<ServiceQuote>({
    collection: "service-quotes",
    where: { id: { equals: saved.quote } },
  });
  const stranger = await businessCustomer(p);
  const baseline = await databaseFingerprints(db);
  const simple = { action: "confirm" as const, quote: saved.quote, key: randomUUID() };
  const detailed = {
    ...simple,
    expectedCustomerID: native.account.id,
    expectedQuoteUpdatedAt: quote!.updatedAt,
  };
  for (const [customer, body] of [
    [old.identity, simple],
    [native.identity, detailed],
    [
      old.identity,
      { ...detailed, expectedCustomerID: old.account.id, confirmationTrack: "legacy" },
    ],
  ] as const)
    await assert.rejects(() => confirmQuote(p, customer, body), { status: 409 });
  await assert.rejects(
    () =>
      confirmQuote(p, stranger.identity, {
        ...detailed,
        expectedCustomerID: stranger.account.id,
      }),
    { status: 404 },
  );
  assert.deepEqual(
    await databaseFingerprints(db),
    baseline,
    "old confirmation must never mutate format3",
  );
  await businessTransaction(p, async (req) => {
    const { assertLegacyCaseWritable } =
      await import("../../src/server/business/quote-v3-legacy-guard");
    await assert.rejects(() => assertLegacyCaseWritable(p, c.id, req), { status: 409 });
  });
  console.log(
    "PASS B07 legacy case-wide staff/AI seal, original legacy key replay, authorized old 3/5/6-field customer protocols reject format3",
  );
}

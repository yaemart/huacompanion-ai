import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Payload } from "payload";
import { allocationFixture } from "./finance-allocate-fixture";
import { append } from "../../src/server/delivery/resources";
import { resourceWrite } from "../../src/server/delivery/resource-transaction";
import { changeDecisionGrant } from "../../src/server/delivery/decision-grants";
import { draftAmendment, readAmendment } from "../../src/server/delivery/amendments";
import { submitAmendment, reviewAmendment } from "../../src/server/delivery/amendment-review";
import {
  sendAmendment,
  withdrawAmendment,
  confirmAmendment,
  readCustomerAmendment,
} from "../../src/server/delivery/amendment-confirm";
import { financeStorage } from "../../src/server/finance/storage";
import { readBalances } from "../../src/server/finance/balances";

export async function amendmentFixture(
  p: Payload,
  db: pg.Client,
  amount = 180,
  siblings = false,
  paid = 100000,
  release?: (a: Awaited<ReturnType<typeof allocationFixture>>, itemID: number) => Promise<number>,
  pricing?: "collection" | "hundred" | "replacement",
  repeat?: { team: import("../../payload-types").Team; providerID: number },
) {
  const a = await allocationFixture(
    p,
    db,
    false,
    repeat?.team,
    release ? "supplier" : siblings ? "siblings" : "single",
    pricing,
    repeat?.providerID,
  );
  const { plan, f } = a;
  const { caseID, actor, principal, x } = f;
  const { manager } = x;
  const { at } = x.f;
  await a.itemize();
  const payment = await a.pay(paid);
  const original = await a.command(payment, a.part(0, 0, paid));
  await a.send(original);
  const balances = async () => {
    const b = await financeStorage(p, true, (ctx) => readBalances(ctx, caseID));
    assert.equal(b.status, "known");
    return b;
  };
  const items = (
    await db.query("SELECT id,line_id FROM delivery_items WHERE service_case_id=$1 ORDER BY id", [
      caseID,
    ])
  ).rows;
  const itemID = Number(items[0].id);
  const source = {
    caseID,
    quoteID: plan.quoteID,
    quoteRevision: plan.quoteRevision,
    contractFingerprint: plan.contractFingerprint,
    expectedCaseRevision: await f.revision(),
  };
  const first = x.body.quote.lines[0];
  let currentRevision = 2;
  if (release) currentRevision = await release(a, itemID);
  else {
    // Seed signed historical evidence only. The F13 runtime payment gate remains closed.
    const work = {
      ...source,
      itemID,
      lineId: plan.lines[0].lineId,
      expectedActorID: Number(actor.id),
      expectedItemRevision: 1,
      protocol: "delivery-execution-v1" as const,
      operationKey: randomUUID(),
    };
    await resourceWrite(p, actor, "work", work, async (ctx) => {
      const e = await append(
        ctx,
        work,
        first.capabilityID,
        { startsAt: at(-4), endsAt: at(1), expiresAt: at(-5), details: {} },
        at(-1),
        "paused",
        null,
        "paused",
      );
      return {
        ...e,
        result: {
          ...e.result,
          report: {
            unit: "minute",
            amount,
            performedAt: at(-1),
            goal: "not-achieved",
            summary: "部分完成",
            complete: false,
          },
        },
      };
    });
  }
  await changeDecisionGrant(p, manager, {
    protocol: "delivery-decision-grant-v1",
    action: "grant",
    caseID,
    customerID: f.body.expectedCustomerID,
    expectedActorID: manager.id,
    operationKey: randomUUID(),
    expectedRevision: 0,
    expectedViewRevision: 1,
    basis: "self",
    evidence: "Fictional verified",
    validUntil: at(24),
  });
  await x.f.retirePrice({ id: first.priceID, revision: 3 });
  const price = await x.f.createPrice({ unit: "per-hour", baseMinor: 12000 });
  const next = structuredClone(first);
  if (pricing === "replacement") {
    const { assemblyProvider } = await import("./quote-assembly-fixture");
    const provider = await assemblyProvider(x.f);
    const capability = await x.f.createCapability(x.f.operator, {
      subjectType: "provider",
      staff: null,
      provider: provider.id,
      backup: x.f.alternative.id,
    });
    next.fulfillment = "supplier";
    next.capabilityID = capability.id;
    next.responsibility.execution = {
      ...next.responsibility.execution,
      kind: "provider",
      id: provider.id,
    };
  } else if (release) {
    next.fulfillment = "direct";
    next.capabilityID = x.f.alternative.id;
    next.responsibility.execution = {
      kind: "staff",
      id: x.f.other.id,
      duty: "Remaining interpretation",
      basisRef: "Fictional replacement",
    };
  }
  next.priceID = price.id;
  next.quantity = pricing === "replacement" ? 2 : 7;
  next.clientLineKey = randomUUID();
  next.serviceWindow.startsAt =
    pricing === "replacement" ? new Date(Date.now() + 20000).toISOString() : at(3);
  const replacementAmount = next.quantity * 12000;
  const common = {
    ...source,
    protocol: "delivery-amendment-v1",
    previousFingerprint: source.contractFingerprint,
    expectedActorID: actor.id,
  };
  const input = () => ({
    ...common,
    paymentPlan: {
      previousVersion: 1,
      lines: [
        {
          ...f.lines[0],
          clientLineKey: next.clientLineKey,
          amountMinor: replacementAmount,
          installments: [
            {
              ...f.lines[0].installments[0],
              installmentID: randomUUID(),
              amountMinor: replacementAmount,
            },
          ],
        },
      ],
    },
    action: "draft",
    operationKey: randomUUID(),
    reason: "替补",
    quote: { ...x.body.quote, lines: [next] },
    mapping: items.map((i, k) => ({
      itemID: i.id,
      lineId: i.line_id,
      expectedItemRevision: k ? 1 : currentRevision,
      expectedDecisionRevision: 0,
      ...(k ? { action: "keep" } : { action: "replace", clientLineKey: next.clientLineKey }),
    })),
  });
  const draft = (cmd: unknown) => draftAmendment(p, actor, cmd);
  const prepare = async (
    remove = false,
    previous?: { itemID: number; lineId: string; fingerprint: string; version: number },
  ) => {
    const cmd = input();
    if (previous) {
      cmd.previousFingerprint = previous.fingerprint;
      cmd.paymentPlan.previousVersion = previous.version;
      const clientLineKey = randomUUID();
      cmd.paymentPlan.lines[0].clientLineKey = clientLineKey;
      cmd.quote.lines = [
        { ...next, clientLineKey, serviceWindow: { ...next.serviceWindow, startsAt: at(4) } },
      ];
      cmd.mapping = [
        {
          itemID: previous.itemID,
          lineId: previous.lineId,
          expectedItemRevision: 1,
          expectedDecisionRevision: 0,
          action: "replace",
          clientLineKey,
        },
      ];
    }
    const d = await draft(
      remove
        ? {
            ...cmd,
            paymentPlan: { previousVersion: 1, lines: [] },
            quote: { expiresAt: cmd.quote.expiresAt },
            mapping: [
              {
                itemID,
                lineId: plan.lines[0].lineId,
                expectedItemRevision: currentRevision,
                expectedDecisionRevision: 0,
                action: "remove",
              },
            ],
          }
        : cmd,
    );
    const { amendmentID, fingerprint } = d;
    const key = {
      ...common,
      previousFingerprint: cmd.previousFingerprint,
      amendmentID,
      fingerprint,
    };
    await submitAmendment(p, actor, {
      ...key,
      action: "submit",
      expectedRevision: 1,
      operationKey: randomUUID(),
    });
    const info = await readAmendment(p, manager, caseID, amendmentID);
    await reviewAmendment(p, manager, {
      ...key,
      action: "review",
      expectedRevision: 2,
      operationKey: randomUUID(),
      expectedActorID: manager.id,
      decision: "approved",
      selfReview: false,
      reason: "复核替补",
      confirmations: info.review!.required,
    });
    const finance = info.review!.finance!;
    const approval = {
      protocol: "finance-v1",
      action: "approve-terms",
      expectedActorID: f.independent.id,
      operationKey: randomUUID(),
      caseID,
      expectedCaseRevision: source.expectedCaseRevision,
      objectID: finance.termsID,
      expectedRevision: finance.version,
      termsVersion: finance.version,
      termsDigest: finance.digest,
      effectiveFingerprint: fingerprint,
      jointDigest: finance.jointDigest,
    };
    const approve = () => a.send(approval);
    const send = () =>
      sendAmendment(p, actor, {
        ...key,
        action: "send",
        expectedRevision: 3,
        operationKey: randomUUID(),
      });
    const withdraw = () =>
      withdrawAmendment(p, actor, {
        ...key,
        action: "withdraw",
        expectedRevision: 4,
        operationKey: randomUUID(),
        reason: "重新核对",
      });
    const read = () => readCustomerAmendment(p, principal, caseID, amendmentID);
    const confirm = (cmd: unknown) => confirmAmendment(p, principal, cmd);
    const command = async (action = "confirm") => ({
      ...(await read()).target,
      explicit: true,
      ...(action === "confirm" ? { agree: true } : {}),
      operationKey: randomUUID(),
      action,
    });
    return { key, approval, approve, send, withdraw, read, confirm, command, info };
  };
  return { a, balances, prepare, draft, input, original, payment, itemID, next };
}

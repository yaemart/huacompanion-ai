import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { resourceFixture } from "./delivery-resource-fixture";
import { readCaseProgress } from "../../src/server/delivery/case-progress";
import { resourceWrite } from "../../src/server/delivery/resource-transaction";
import { append } from "../../src/server/delivery/resources";
import { changeDecisionGrant } from "../../src/server/delivery/decision-grants";
import { decideDelivery } from "../../src/server/delivery/decisions";
import { draftAmendment, readAmendment } from "../../src/server/delivery/amendments";
import { submitAmendment, reviewAmendment } from "../../src/server/delivery/amendment-review";
import {
  sendAmendment,
  customerDeliveryWorkspace,
  confirmAmendment,
  readCustomerAmendment,
} from "../../src/server/delivery/amendment-confirm";

// Historical C11 evidence only. Do not enable a clearance fixture or weaken the live funds gate.
export async function history(p: Payload, x: Awaited<ReturnType<typeof resourceFixture>>) {
  const { source, f, manager, principal } = x;
  const { caseID } = source;
  const { actor, at } = f;
  const initial = await readCaseProgress(p, manager, caseID);
  const [vendor, material] = initial.items;
  const work = {
    ...source,
    itemID: vendor.itemID,
    lineId: vendor.lineId,
    expectedActorID: Number(actor.id),
    expectedItemRevision: 1,
    protocol: "delivery-execution-v1" as const,
    operationKey: randomUUID(),
  };
  await resourceWrite(p, actor, "work", work, async (ctx) => {
    const e = await append(
      ctx,
      work,
      x.body.quote.lines[0].capabilityID,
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
          amount: 180,
          performedAt: at(-1),
          goal: "not-achieved",
          summary: "历史已做三小时",
          complete: false,
        },
      },
    };
  });
  await changeDecisionGrant(p, manager, {
    protocol: "delivery-decision-grant-v1",
    action: "grant",
    caseID,
    customerID: x.customer.account.id,
    expectedActorID: manager.id,
    operationKey: randomUUID(),
    expectedRevision: 0,
    expectedViewRevision: 1,
    basis: "self",
    evidence: "Fictional historical grant",
    validUntil: at(24),
  });
  const common = {
    ...source,
    protocol: "delivery-amendment-v1",
    previousFingerprint: source.contractFingerprint,
    expectedActorID: f.operator.id,
  };
  const line = structuredClone(x.body.quote.lines[1]);
  line.serviceWindow.startsAt = at(3);
  line.clientLineKey = randomUUID();
  const current = await readCaseProgress(p, manager, caseID);
  const a = await draftAmendment(p, actor, {
    ...common,
    action: "draft",
    reason: "Historical change",
    operationKey: randomUUID(),
    quote: { ...x.body.quote, lines: [line] },
    mapping: current.items.map((i) => ({
      itemID: i.itemID,
      lineId: i.lineId,
      expectedItemRevision: i.revision,
      expectedDecisionRevision: i.decisionRevision,
      ...(i.itemID === material.itemID
        ? { action: "replace", clientLineKey: line.clientLineKey }
        : { action: "keep" }),
    })),
  });
  const target = { ...common, amendmentID: a.amendmentID, fingerprint: a.fingerprint };
  await submitAmendment(p, actor, {
    ...target,
    action: "submit",
    operationKey: randomUUID(),
    expectedRevision: 1,
  });
  const info = await readAmendment(p, manager, caseID, a.amendmentID);
  await reviewAmendment(p, manager, {
    ...target,
    action: "review",
    operationKey: randomUUID(),
    expectedRevision: 2,
    expectedActorID: f.manager.id,
    decision: "approved",
    selfReview: false,
    reason: "Reviewed",
    confirmations: info.review!.required,
  });
  await sendAmendment(p, actor, {
    ...target,
    action: "send",
    operationKey: randomUUID(),
    expectedRevision: 3,
  });
  const change = {
    ...(await readCustomerAmendment(p, principal, caseID, a.amendmentID)).target,
    action: "confirm",
    explicit: true,
    operationKey: randomUUID(),
  };
  const receipt = await confirmAmendment(p, principal, change);
  const read = () => customerDeliveryWorkspace(p, principal, caseID);
  const item = (await read()).items.find((i) => i.target.itemID === vendor.itemID)!;
  assert.ok(item.options.includes("dispute"));
  const decision = {
    ...item.target,
    protocol: "delivery-decision-v1",
    explicit: true,
    operationKey: randomUUID(),
    choice: "dispute",
    reason: "Review the three reported hours",
  };
  const result = await decideDelivery(p, principal, decision);
  assert.equal(result.status, "disputed");
  return {
    caseID,
    token: x.customer.token,
    confirmation: x.confirmation,
    change,
    receipt,
    decision,
    result,
    view: await read(),
  };
}
export type History = Awaited<ReturnType<typeof history>>;

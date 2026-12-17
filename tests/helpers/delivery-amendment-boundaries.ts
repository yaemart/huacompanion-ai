import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import type { resourceFixture } from "./delivery-resource-fixture";
import { readCaseProgress } from "../../src/server/delivery/case-progress";
import { draftAmendment, readAmendment } from "../../src/server/delivery/amendments";
import { submitAmendment, reviewAmendment } from "../../src/server/delivery/amendment-review";
import {
  sendAmendment,
  withdrawAmendment,
  confirmAmendment,
  readCustomerAmendment,
} from "../../src/server/delivery/amendment-confirm";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { currentDecisionGrant } from "../../src/server/delivery/decision-grants";
import { readDeliveryTransaction } from "../../src/server/delivery/transaction";
import { deliveryContext } from "../../src/server/delivery/resource-transaction";
const status = (v: Promise<unknown>) =>
  v.then(
    () => 200,
    (e: unknown) => (e as { status: number }).status,
  );
export async function reviewBoundaries(
  p: Payload,
  db: pg.Client,
  x: Awaited<ReturnType<typeof resourceFixture>>,
  previousFingerprint: string,
) {
  const { f, source, principal, manager } = x;
  const { caseID } = source;
  const customerID = x.customer.account.id;
  const grant = (
    await db.query(
      "SELECT id,record FROM delivery_decision_grants WHERE service_case_id=$1 AND customer_id=$2 AND action='grant'",
      [caseID, customerID],
    )
  ).rows[0];
  const expiry = JSON.parse(grant.record).cmd.validUntil as string;
  const at = async (when: string) =>
    readDeliveryTransaction(p, async (req) =>
      currentDecisionGrant(await deliveryContext(p, req, true), { caseID, customerID }, when),
    );
  assert.equal(await at(new Date(Date.parse(expiry) - 1).toISOString()), grant.id);
  const atExpiry = await at(expiry);
  const common = {
    protocol: "delivery-amendment-v1",
    ...source,
    previousFingerprint,
    expectedActorID: f.operator.id,
  };
  const items = (await readCaseProgress(p, manager, caseID)).items;
  const line = structuredClone(x.body.quote.lines[1]);
  line.serviceWindow.startsAt = f.at(8);
  const draft = (operationKey: string) =>
    draftAmendment(p, f.actor, {
      ...common,
      operationKey,
      action: "draft",
      reason: "Review",
      quote: { ...x.body.quote, lines: [line] },
      mapping: [
        ...items
          .filter((i) => i.status !== "cancelled")
          .map((i) => ({
            itemID: i.itemID,
            lineId: i.lineId,
            expectedItemRevision: i.revision,
            expectedDecisionRevision: i.decisionRevision,
            action: "keep",
          })),
        { action: "add", clientLineKey: line.clientLineKey },
      ],
    });
  const approve = async () => {
    const d = await draft(randomUUID());
    const target = { ...common, amendmentID: d.amendmentID, fingerprint: d.fingerprint };
    const key = randomUUID();
    await submitAmendment(p, f.actor, {
      ...target,
      action: "submit",
      operationKey: key,
      expectedRevision: 1,
    });
    const info = await readAmendment(p, manager, caseID, d.amendmentID);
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
    return { target, key };
  };
  const hidden = await approve();
  const withdrawalKey = randomUUID();
  await withdrawAmendment(p, f.actor, {
    ...hidden.target,
    action: "withdraw",
    reason: "Not issued",
    operationKey: withdrawalKey,
    expectedRevision: 3,
  });
  const { target, key } = await approve();
  const sent = { ...target, action: "send", operationKey: key, expectedRevision: 3 };
  const submitToSend = await status(sendAmendment(p, f.actor, sent));
  assert.equal(submitToSend, 409);
  sent.operationKey = randomUUID();
  await sendAmendment(p, f.actor, sent);
  const withdrawToDraft = await status(draft(withdrawalKey));
  const read = () => readCustomerAmendment(p, principal, caseID, sent.amendmentID);
  const offer = await read();
  assert.equal(offer.canConfirm, true);
  const cmd = { ...offer.target, explicit: true, operationKey: randomUUID(), action: "confirm" };
  const concealedRead = await status(
    readCustomerAmendment(p, principal, caseID, hidden.target.amendmentID),
  );
  const concealedWrite = await status(
    confirmAmendment(p, principal, { ...cmd, amendmentID: hidden.target.amendmentID }),
  );
  await providerCapabilityCommand(p, manager, {
    action: "pause",
    id: f.alternative.id,
    operationKey: randomUUID(),
    expectedActorID: f.manager.id,
    teamID: f.team.id,
    expectedRevision: 2,
    reason: "No longer eligible",
  });
  const eligible = (await read()).canConfirm;
  await assert.rejects(confirmAmendment(p, principal, cmd), { status: 409 });
  assert.deepEqual(
    { atExpiry, submitToSend, withdrawToDraft, concealedRead, concealedWrite, eligible },
    {
      atExpiry: null,
      submitToSend: 409,
      withdrawToDraft: 409,
      concealedRead: 404,
      concealedWrite: 404,
      eligible: false,
    },
  );
  console.log(
    "PASS exclusive grant deadline, unified staff keys, hidden withdrawal and lost eligibility",
  );
}

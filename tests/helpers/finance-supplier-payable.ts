import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import type { supplierJourney } from "./finance-journey";
import { payableCommand } from "../../src/server/finance/commands";
import { decisionSeal } from "../../src/server/delivery/decision-transaction";
import { serviceProof, parseOutflow } from "../../src/lib/finance/outflow-protocol";
import { digestOutflow } from "../../src/lib/finance/digest";

export async function supplierFixture(
  p: Payload,
  db: pg.Client,
  { x, target }: Awaited<ReturnType<typeof supplierJourney>>,
) {
  const { a } = x;
  const { actor, caseID, independent, make } = a.f;
  const { user } = await make(randomUUID());
  const reviewer = Number(user.id);
  const operator = Number(actor.id),
    finance = Number(independent.id);
  await a.grant(operator, "record-service-evidence", 1);
  await a.grant(reviewer, "approve-payable", 1);
  const revoke = await a.grant(finance, "propose-payable", 3);
  const send = (cmd: unknown) => payableCommand(p, { kind: "staff", user: actor }, cmd);
  const propose = (cmd: unknown) => payableCommand(p, { kind: "staff", user: independent }, cmd);
  const approve = (cmd: unknown) => payableCommand(p, { kind: "staff", user }, cmd);
  const { source } = await x.balances();
  const base = {
    protocol: "finance-outflow-v1",
    caseID,
    expectedCaseRevision: await a.f.revision(),
    termsDigest: source.digest,
    termsVersion: source.version,
    effectiveFingerprint: source.plan.effectiveFingerprint,
  };
  const fresh = { objectID: null, expectedRevision: 0 };
  const item = async (second = false) => {
    const itemID = second ? target.itemID! : x.itemID;
    const row = second ? x.next : a.f.x.body.quote.lines[0];
    const itemKey = second ? target.lineId : a.plan.lines[0].lineId;
    const assignment = (
      await db.query(
        `SELECT max(a.revision) revision, max(a.reservation_id) reservation
 FROM delivery_arrangements a WHERE item_id=$1`,
        [itemID],
      )
    ).rows[0];
    const itemRevision = assignment.revision;
    const { at } = a.f.x.f;
    const contract = {
      beneficiaryRef: randomUUID(),
      providerID: row.responsibility.execution.id,
      agreementRef: randomUUID(),
      contractVersion: 1,
      priceVersion: 1,
      validFrom: at(-24),
      validUntil: at(24),
      currency: "CNY",
      unit: "hour",
      unitMinor: second ? 12000 : 10000,
    };
    function record(
      patch: object = {},
      segmentKey = randomUUID(),
      previousDigest: string | null = null,
    ) {
      const proof = serviceProof({
        ...contract,
        assignmentID: assignment.reservation,
        executor: second ? "Replacement interpreter" : "Supplier interpreter",
        from: 0,
        to: second ? 120 : 60,
        acceptanceRef: randomUUID(),
        reviewerID: Number(a.f.x.manager.id),
        acceptedAt: new Date().toISOString(),
        disputeRef: randomUUID(),
        dispute: "clear",
        dueAt: at(1),
        ...patch,
      });
      const attestation = decisionSeal(p, "service-acceptance-v1", [
        caseID,
        itemKey,
        itemRevision,
        segmentKey,
        previousDigest,
        proof,
      ]);
      return {
        ...base,
        ...fresh,
        action: "record-service-evidence",
        operationKey: randomUUID(),
        expectedActorID: operator,
        itemKey,
        itemRevision,
        segmentKey,
        previousDigest,
        proof,
        attestation,
      };
    }
    return { record, itemID, contract };
  };
  return {
    base,
    send,
    propose,
    approve,
    revoke,
    item,
    proposal: (fields: object) => ({
      ...base,
      ...fresh,
      expectedActorID: finance,
      action: "propose-payable",
      operationKey: randomUUID(),
      ...fields,
    }),
    approval: (cmd: object, objectID: number) => ({
      ...cmd,
      action: "approve-payable",
      expectedActorID: reviewer,
      operationKey: randomUUID(),
      objectID,
      expectedRevision: 1,
      proposalDigest: digestOutflow(parseOutflow(cmd)),
    }),
  };
}

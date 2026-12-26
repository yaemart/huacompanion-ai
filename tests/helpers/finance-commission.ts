import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import { payableCommand } from "../../src/server/finance/commands";
import { commissionStatus } from "../../src/server/finance/commission-adjustments";
import { financeStorage } from "../../src/server/finance/storage";
import { decisionSeal } from "../../src/server/delivery/decision-transaction";
import { digestOutflow } from "../../src/lib/finance/digest";
import { parseOutflow, commissionAgreement } from "../../src/lib/finance/outflow-protocol";
import type { attemptFixture } from "./finance-refund-attempts";

export async function partnerFixture(p: Payload, f: Awaited<ReturnType<typeof attemptFixture>>) {
  const { a, base } = f;
  const { at } = a.f.x.f;
  const applicant = (await a.f.make(randomUUID())).user;
  const manager = (await a.f.make(randomUUID())).user;
  const revoke = await a.grant(Number(applicant.id), "propose-payable", 1);
  await a.grant(Number(manager.id), "approve-payable", 1);
  const propose = (cmd: unknown) => payableCommand(p, { kind: "staff", user: applicant }, cmd);
  const approve = (cmd: unknown) => payableCommand(p, { kind: "staff", user: manager }, cmd);
  const status = () => financeStorage(p, true, (ctx) => commissionStatus(ctx, base.caseID));
  const attributionKey = randomUUID();
  const request = (
    previousPayableID: number | null = null,
    observationSeconds = 0,
    basisPoints = 1000,
    contract?: ReturnType<typeof commissionAgreement>,
    beneficiaryRef = randomUUID(),
  ) => {
    const agreement = commissionAgreement({
      decisionRef: randomUUID(),
      contractRef: contract?.contractRef ?? randomUUID(),
      previousPayableID,
      validFrom: contract?.validFrom ?? at(-2),
      validUntil: contract?.validUntil ?? at(2),
      observationSeconds,
      rounding: "half-up",
      clawback: "recalculate",
      calculation: { kind: "percentage", basisPoints },
    });
    const attributionRevision = previousPayableID ? 2 : 1;
    const ruleVersion = previousPayableID ? 2 : 1;
    const basis = {
      kind: "commission",
      attributionKey,
      attributionRevision,
      ruleVersion,
      agreement,
    };
    const contractVersion = 1,
      currency = "CNY",
      dueAt = at(1);
    const basisDigest = decisionSeal(p, "commission-approval-v1", [
      base.caseID,
      base.termsDigest,
      attributionKey,
      attributionRevision,
      ruleVersion,
      beneficiaryRef,
      contractVersion,
      currency,
      dueAt,
      agreement,
    ]);
    return {
      ...base,
      expectedActorID: Number(applicant.id),
      objectID: null,
      expectedRevision: 0,
      action: "propose-payable",
      operationKey: randomUUID(),
      contractVersion,
      currency,
      dueAt,
      beneficiaryRef,
      basis,
      basisDigest,
      amountMinor: 8 * basisPoints,
    };
  };
  const review = (proposal: object, objectID: number) => ({
    ...proposal,
    objectID,
    action: "approve-payable",
    expectedRevision: 1,
    operationKey: randomUUID(),
    expectedActorID: Number(manager.id),
    proposalDigest: digestOutflow(parseOutflow(proposal)),
  });
  return { propose, approve, request, review, status, revoke };
}

import assert from "node:assert/strict";
import { sql } from "@payloadcms/db-postgres";
import { financeStorage } from "../../src/server/finance/storage";
import { randomUUID, createHash } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import type { holdFixture } from "./finance-refund-holds";
import { payableCommand } from "../../src/server/finance/commands";
import { decisionSeal } from "../../src/server/delivery/decision-transaction";
import { digestOutflow } from "../../src/lib/finance/digest";
import { parseOutflow } from "../../src/lib/finance/outflow-protocol";

type Fixture = Awaited<ReturnType<typeof holdFixture>>;
const digest = (c: unknown) => digestOutflow(parseOutflow(c));

export async function remittanceFixture(
  p: Payload,
  db: pg.Client,
  f: Fixture,
  e: { paymentKey: string; allocationKey: string; allocationRevision: number },
  options: {
    amount?: number;
    validUntil?: string;
    linked?: {
      beneficiaryRef: string;
      destinationRef: ReturnType<typeof randomUUID>;
      revoke: () => Promise<unknown>;
    };
  } = {},
) {
  const { a, proposer, approver, base } = f;
  const { at } = a.f.x.f;
  const applicant = Number(proposer.user.id);
  const manager = Number(approver.user.id);
  const grant = async () => {
    await a.grant(applicant, "propose-payable", 5);
    await a.grant(applicant, "propose-settlement", 6);
    await a.grant(applicant, "start-outflow", 7);
    await a.grant(applicant, "mark-outflow-unknown", 8);
    await a.grant(applicant, "record-outflow", 9);
    const revoke = await a.grant(applicant, "record-remittance-return", 10);

    await a.grant(manager, "approve-payable", 2);
    await a.grant(manager, "approve-settlement", 3);
    await a.grant(manager, "verify-outflow", 4);
    await a.grant(manager, "verify-remittance-return", 5);
    return revoke;
  };
  const revoke = options.linked?.revoke ?? (await grant());
  const propose = (c: unknown) => payableCommand(p, proposer, c);
  const approve = (c: unknown) => payableCommand(p, approver, c);
  const fresh = { ...base, expectedActorID: applicant, objectID: null, expectedRevision: 0 };
  const providerID = a.plan.lines[2].beneficiary!.id;
  const destinationRef = options.linked?.destinationRef ?? randomUUID(),
    beneficiaryRef = options.linked?.beneficiaryRef ?? randomUUID();
  const agreement = {
    agreementRef: randomUUID(),
    providerID,
    destinationRef,
    validFrom: at(-2),
    validUntil: options.validUntil ?? at(2),
  };
  const { paymentKey, allocationKey, allocationRevision } = e;
  const basis = { kind: "remittance", paymentKey, allocationKey, allocationRevision, agreement };
  const contractVersion = 1,
    currency = "CNY",
    dueAt = at(-1),
    amountMinor = options.amount ?? 10000;
  const basisDigest = decisionSeal(p, "remittance-agreement-v1", [
    base.caseID,
    base.termsDigest,
    paymentKey,
    allocationKey,
    allocationRevision,
    agreement.agreementRef,
    providerID,
    destinationRef,
    agreement.validFrom,
    agreement.validUntil,
    beneficiaryRef,
    contractVersion,
    currency,
    amountMinor,
    dueAt,
  ]);
  const request = {
    ...fresh,
    action: "propose-payable",
    operationKey: randomUUID(),
    contractVersion,
    beneficiaryRef,
    currency,
    dueAt,
    amountMinor,
    basis,
    basisDigest,
  };
  const review = (proposal: object, objectID: number, action: string) => ({
    ...proposal,
    action,
    objectID,
    expectedRevision: 1,
    operationKey: randomUUID(),
    expectedActorID: manager,
    proposalDigest: digest(proposal),
  });
  await assert.rejects(
    propose({
      ...request,
      basis: { kind: "remittance", paymentKey, allocationKey, allocationRevision },
    }),
    { status: 409 },
  );
  await assert.rejects(propose({ ...request, beneficiaryRef: randomUUID() }), { status: 409 });
  const saved = await propose(request);
  await assert.rejects(propose({ ...request, operationKey: randomUUID() }), { status: 409 });
  await approve(review(request, saved.objectID, "approve-payable"));
  const payableID = (
    await db.query("SELECT payable_id FROM finance_payables WHERE collection_key=$1", [
      allocationKey,
    ])
  ).rows[0].payable_id;
  const prepare = async (amountMinor: number, expiresAt = at(1)) => {
    const entries = [{ payableID, payableRevision: 2, allocationRevision, currency, amountMinor }];
    const proposal = {
      ...fresh,
      ...base,
      operationKey: randomUUID(),
      action: "propose-settlement",
      beneficiaryRef,
      destinationRef,
      entries,
      expiresAt,
    };
    const result = await propose(proposal);
    const approval = review(proposal, result.objectID, "approve-settlement");
    const send = () => approve(approval);
    const hold = {
      kind: "settlement",
      approvalID: 0,
      holdKey: approval.operationKey,
      holdRevision: 1,
      amountMinor,
      currency,
      beneficiaryRef,
      destinationRef,
      entries,
    };
    const active = async () => {
      const row = await db.query("SELECT event_id FROM finance_receipts WHERE operation_key=$1", [
        approval.operationKey,
      ]);
      assert.equal(row.rowCount, 1);
      return { ...hold, approvalID: row.rows[0].event_id };
    };
    const cancel = async () =>
      propose({
        ...base,
        expectedActorID: applicant,
        operationKey: randomUUID(),
        action: "cancel-outflow",
        objectID: result.objectID,
        expectedRevision: 2,
        hold: await active(),
        reason: "Not started",
      });
    const attempt = async () => {
      const hold = await active();
      const attemptKey = randomUUID();
      const command = (action: string, expectedRevision: number, expectedActorID = applicant) => ({
        ...base,
        action,
        expectedRevision,
        expectedActorID,
        operationKey: randomUUID(),
        objectID: result.objectID,
      });
      const start = { ...command("start-outflow", 2), attemptKey, hold };
      const unknown = {
        ...command("mark-outflow-unknown", 3),
        attemptKey,
        hold,
        reason: "Unconfirmed",
      };
      const proof = async (amountMinor: number, originalEventID?: number, patch: object = {}) => {
        const external = {
          channel: "fixture-bank",
          merchantAccountID: 7,
          reference: randomUUID().replaceAll("-", ""),
          occurredAt: new Date().toISOString(),
          amountMinor,
          currency,
        };
        const settlement = {
          ...external,
          attemptKey,
          hold,
          payee: { kind: "company" },
          direction: originalEventID ? "inbound" : "outbound",
          outcome: "settled",
          ...(originalEventID ? { originalEventID, allocationKey, allocationRevision } : {}),
          ...patch,
        };
        const reference = randomUUID();
        const contentDigest = createHash("sha256")
          .update(JSON.stringify([reference, settlement]))
          .digest("hex");
        await financeStorage(p, false, async ({ query }) => {
          await query(sql`INSERT INTO finance_payment_evidence(reference,case_id,source,content_digest,settlement)
          VALUES(${reference},${base.caseID},'bank',${contentDigest},${JSON.stringify(settlement)}::jsonb)`);
        });
        return { ...external, evidence: { source: "bank", reference, contentDigest } };
      };
      const outgoing = async () => {
        const record = {
          ...command("record-outflow", 4),
          attemptKey,
          hold,
          ...(await proof(amountMinor)),
        };
        await propose(record);
        const verify = {
          ...record,
          ...command("verify-outflow", 5, manager),
          recordDigest: digest(record),
        };
        await approve(verify);
        return Number(
          (
            await db.query("SELECT event_id FROM finance_receipts WHERE operation_key=$1", [
              verify.operationKey,
            ])
          ).rows[0].event_id,
        );
      };
      const returned = async (
        originalEventID: number,
        amount: number,
        rev = 6,
        patch: object = {},
      ) => {
        const record = {
          ...command("record-remittance-return", rev),
          originalEventID,
          allocationKey,
          allocationRevision,
          ...(await proof(amount, originalEventID, patch)),
        };
        const verify = {
          ...record,
          ...command("verify-remittance-return", rev + 1, manager),
          recordDigest: digest(record),
        };
        return { record, verify };
      };
      return { start, unknown, outgoing, returned };
    };
    return { approval, send, cancel, active, attempt };
  };
  return { prepare, propose, approve, revoke, destinationRef, beneficiaryRef, payableID };
}

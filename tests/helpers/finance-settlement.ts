import { sql } from "@payloadcms/db-postgres";
import { randomUUID, createHash } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { payableCommand } from "../../src/server/finance/commands";
import { digestOutflow } from "../../src/lib/finance/digest";
import { parseOutflow } from "../../src/lib/finance/outflow-protocol";
import { financeStorage } from "../../src/server/finance/storage";
import { settlementPosition } from "../../src/server/finance/settlements";
import type { allocationFixture } from "./finance-allocate-fixture";

type Account = {
  id: number;
  objectID: number;
  fields: { beneficiaryRef: string; currency: string };
};
type Allocation = {
  payableID: number;
  payableRevision: number;
  allocationRevision: number;
  amountMinor: number;
  currency: string;
};
const digest = (cmd: unknown) => digestOutflow(parseOutflow(cmd));
export async function settlementFixture(
  p: Payload,
  db: pg.Client,
  a: Awaited<ReturnType<typeof allocationFixture>>,
  base: { caseID: number },
) {
  const { caseID } = base;
  const { at } = a.f.x.f;
  const applicant = (await a.f.make(randomUUID())).user;
  const manager = (await a.f.make(randomUUID())).user;
  const actorID = Number(applicant.id);
  const reviewerID = Number(manager.id);
  const send = (cmd: unknown) => payableCommand(p, { kind: "staff", user: applicant }, cmd);
  const review = (cmd: unknown) => payableCommand(p, { kind: "staff", user: manager }, cmd);
  for (const [n, role] of [
    "resolve-dispute",
    "start-outflow",
    "mark-outflow-unknown",
    "record-outflow",
    "cancel-outflow",
    "dispute-payable",
  ].entries())
    await a.grant(actorID, role, n + 1);
  for (const [n, role] of [
    "approve-settlement",
    "verify-outflow",
    "fail-outflow",
    "resolve-dispute",
  ].entries())
    await a.grant(reviewerID, role, n + 1);
  const revoke = await a.grant(actorID, "propose-settlement", 7);
  const event = async (key: string) =>
    Number(
      (await db.query("SELECT event_id FROM finance_receipts WHERE operation_key=$1", [key]))
        .rows[0].event_id,
    );
  const command = (
    action: string,
    objectID: number | null,
    expectedRevision: number,
    expectedActorID = actorID,
  ) => ({
    ...base,
    action,
    operationKey: randomUUID(),
    expectedActorID,
    objectID,
    expectedRevision,
  });
  const evidence = async (settlement: object) => {
    const reference = randomUUID();
    const contentDigest = createHash("sha256")
      .update(JSON.stringify([reference, settlement]))
      .digest("hex");
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_payment_evidence(reference,case_id,source,content_digest,settlement)
 VALUES(${reference},${caseID},'bank',${contentDigest},${JSON.stringify(settlement)}::jsonb)`);
    });
    return { reference, contentDigest, source: "bank" };
  };
  const read = (id: number) =>
    financeStorage(p, true, (ctx) => settlementPosition(ctx, caseID, id));
  const entry = async (payableID: number, amountMinor: number) => {
    const { payableRevision, allocationRevision } = await read(payableID);
    return { payableID, payableRevision, allocationRevision, amountMinor, currency: "CNY" };
  };
  const request = (beneficiaryRef: string, entries: Allocation[]) => ({
    ...command("propose-settlement", null, 0),
    beneficiaryRef,
    entries,
    destinationRef: randomUUID(),
    expiresAt: at(1),
  });
  const propose = async (proposal: ReturnType<typeof request>) => {
    const saved = await send(proposal);
    const { objectID } = saved;
    const approval = {
      ...proposal,
      ...command("approve-settlement", objectID, 1, reviewerID),
      proposalDigest: digest(proposal),
    };
    const approve = () => review(approval);
    const attempt = async () => {
      const { beneficiaryRef, destinationRef, entries } = proposal;
      const amountMinor = entries.reduce((n, x) => n + x.amountMinor, 0);
      const currency = "CNY";
      const hold = {
        kind: "settlement",
        approvalID: await event(approval.operationKey),
        holdKey: approval.operationKey,
        holdRevision: 1,
        beneficiaryRef,
        destinationRef,
        entries,
        currency,
        amountMinor,
      };
      const attemptKey = randomUUID();
      const start = { ...command("start-outflow", objectID, 2), attemptKey, hold };
      const cancel = {
        ...command("cancel-outflow", objectID, 2),
        hold,
        reason: "Withdraw before execution",
      };
      const unknown = {
        ...command("mark-outflow-unknown", objectID, 3),
        attemptKey,
        hold,
        reason: "No reply",
      };
      const proof = async (
        revision = 3,
        reference: string = randomUUID().replaceAll("-", ""),
        patch: object = {},
      ) => {
        const external = {
          channel: "fixture-bank",
          merchantAccountID: 7,
          reference,
          occurredAt: new Date().toISOString(),
          currency,
          amountMinor,
        };
        const bank = {
          ...external,
          attemptKey,
          hold,
          payee: { kind: "company" },
          direction: "outbound",
          ...patch,
        };
        const record = {
          ...command("record-outflow", objectID, revision),
          ...external,
          hold,
          attemptKey,
          evidence: await evidence({ ...bank, outcome: "settled" }),
        };
        const verify = {
          ...record,
          ...command("verify-outflow", objectID, revision + 1, reviewerID),
          recordDigest: digest(record),
        };
        const fail = {
          ...command("fail-outflow", objectID, revision, reviewerID),
          hold,
          attemptKey,
          reason: "Bank confirmed not sent",
          evidence: await evidence({ ...bank, outcome: "not-executed" }),
        };
        return { record, verify, fail };
      };
      return { start, cancel, unknown, proof };
    };
    return { approve, approval, attempt, proposal };
  };
  const prepare = async (account: Account, amount: number) =>
    propose(request(account.fields.beneficiaryRef, [await entry(account.id, amount)]));
  const dispute = async (account: Account, fromMinor: number, toMinor: number) => {
    const current = await read(account.id);
    const filed = {
      ...command("dispute-payable", account.objectID, current.payableRevision),
      ...account.fields,
      fromMinor,
      toMinor,
      reason: "Review service interval",
    };
    const saved = await send(filed);
    const disputeID = await event(filed.operationKey);
    const disputeRevision = saved.revision;
    const resolve = async (decision: "release" | "reduce", patch: object = {}) => ({
      ...command(
        "resolve-dispute",
        account.objectID,
        (await read(account.id)).payableRevision,
        reviewerID,
      ),
      disputeID,
      disputeRevision,
      reason: "Independent appeal review",
      evidence: await evidence({
        kind: "payable-review",
        payableID: account.id,
        disputeID,
        disputeRevision,
        decision,
        fromMinor,
        toMinor,
        currency: account.fields.currency,
        beneficiaryRef: account.fields.beneficiaryRef,
        ...patch,
      }),
    });
    return { filed, resolve };
  };
  return { prepare, propose, request, entry, send, review, dispute, actorID, revoke, read };
}
